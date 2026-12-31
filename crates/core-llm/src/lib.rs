mod anthropic;
mod anthropic_run;
mod anthropic_sse;
mod embeddings;
mod openai_http;
mod openai_payload;
mod redact;
mod retry;
mod stream_guard;
mod stream_tools;

use std::collections::{HashMap, VecDeque};
use std::sync::Mutex;
use std::time::Duration;

use anyhow::{Context, Result};
use reqwest::Client;
use serde_json::Value;
use tnexus_protocol::{ChatMessage, LlmConfig, ToolCall};
use tokio_util::sync::CancellationToken;
use tracing::warn;

use crate::openai_payload::{fallback_config, OpenAiFullResponse};
use crate::stream_tools::consume_tool_sse_stream;

pub use crate::stream_tools::StreamDelta;

pub(crate) const CONNECT_TIMEOUT: Duration = Duration::from_secs(10);
pub(crate) const POOL_IDLE_TIMEOUT: Duration = Duration::from_secs(15);
pub(crate) const RESPONSE_TIMEOUT: Duration = Duration::from_secs(90);
pub(crate) const STREAM_IDLE_TIMEOUT: Duration = Duration::from_secs(90);
pub(crate) const BODY_TIMEOUT: Duration = Duration::from_secs(180);

#[derive(Debug, Clone)]
pub struct LlmToolResponse {
    pub content: String,
    pub reasoning_content: String,
    pub tool_calls: Vec<ToolCall>,
    pub prompt_tokens: u32,
    pub completion_tokens: u32,
    pub finish_reason: Option<String>,
}

pub(crate) fn estimate_usage(content: &str, messages: &[ChatMessage]) -> (u32, u32) {
    let prompt: usize = messages.iter().map(|m| m.content.len()).sum();
    (
        (prompt / 4).max(1) as u32,
        (content.len() / 4).max(1) as u32,
    )
}

/// OpenAI-compatible LLM client (works with OpenAI, DeepSeek, Ollama, vLLM, etc.)
pub struct LlmClient {
    pub(crate) http: Client,
    pub(crate) thinking_sigs: Mutex<VecDeque<(String, String)>>,
}

impl Default for LlmClient {
    fn default() -> Self {
        Self::new()
    }
}

impl LlmClient {
    pub fn new() -> Self {
        let http = Client::builder()
            .connect_timeout(CONNECT_TIMEOUT)
            .pool_idle_timeout(POOL_IDLE_TIMEOUT)
            .tcp_keepalive(POOL_IDLE_TIMEOUT)
            .build()
            .unwrap_or_default();
        Self {
            http,
            thinking_sigs: Mutex::new(VecDeque::new()),
        }
    }

    pub(crate) fn remember_thinking_sig(&self, tool_call_id: &str, signature: &str) {
        if tool_call_id.is_empty() || signature.is_empty() {
            return;
        }
        if let Ok(mut queue) = self.thinking_sigs.lock() {
            queue.retain(|(k, _)| k != tool_call_id);
            while queue.len() >= 1024 {
                queue.pop_front();
            }
            queue.push_back((tool_call_id.to_string(), signature.to_string()));
        }
    }

    pub(crate) fn snapshot_thinking_sigs(&self) -> HashMap<String, String> {
        self.thinking_sigs
            .lock()
            .map(|q| q.iter().cloned().collect())
            .unwrap_or_default()
    }

    pub async fn embed_texts(&self, config: &LlmConfig, texts: &[String]) -> Result<Vec<Vec<f32>>> {
        embeddings::fetch_embeddings(&self.http, config, texts).await
    }

    pub async fn stream_chat<F>(
        &self,
        config: &LlmConfig,
        messages: &[ChatMessage],
        on_delta: F,
    ) -> Result<()>
    where
        F: FnMut(String) + Send,
    {
        self.stream_chat_cancellable(config, messages, CancellationToken::new(), on_delta)
            .await
    }

    pub async fn stream_chat_cancellable<F>(
        &self,
        config: &LlmConfig,
        messages: &[ChatMessage],
        cancel: CancellationToken,
        mut on_delta: F,
    ) -> Result<()>
    where
        F: FnMut(String) + Send,
    {
        if cancel.is_cancelled() {
            return Ok(());
        }

        if anthropic::is_anthropic_endpoint(&config.base_url) {
            if let Err(err) =
                crate::anthropic_run::stream_chat(self, config, messages, &cancel, &mut on_delta)
                    .await
            {
                if cancel.is_cancelled() {
                    return Err(err);
                }
                if let Some(fb) = fallback_config(config) {
                    warn!(
                        "Primary model `{}` failed ({err:#}); falling back to `{}`",
                        config.model, fb.model
                    );
                    crate::anthropic_run::stream_chat(self, &fb, messages, &cancel, &mut on_delta)
                        .await?;
                } else {
                    return Err(err);
                }
            }
            return Ok(());
        }

        let resp = match self
            .send_chat_request(config, messages, true, None, &cancel)
            .await
        {
            Ok(r) => r,
            Err(err) => {
                if cancel.is_cancelled() {
                    return Err(err);
                }
                if let Some(fb) = fallback_config(config) {
                    warn!(
                        "Primary model `{}` failed ({err:#}); falling back to `{}`",
                        config.model, fb.model
                    );
                    self.send_chat_request(&fb, messages, true, None, &cancel)
                        .await?
                } else {
                    return Err(err);
                }
            }
        };
        let Some(resp) = resp else {
            return Ok(());
        };

        let _ = consume_tool_sse_stream(resp, &cancel, |delta| {
            if let StreamDelta::Text(text) = delta {
                on_delta(text);
            }
        })
        .await?;
        Ok(())
    }

    /// Non-streaming chat completion with OpenAI Tool Calling support for the Agent loop.
    pub async fn chat_with_tools(
        &self,
        config: &LlmConfig,
        messages: &[ChatMessage],
        tools: &[Value],
    ) -> Result<LlmToolResponse> {
        self.chat_with_tools_cancellable(config, messages, tools, CancellationToken::new())
            .await
    }

    pub async fn chat_with_tools_cancellable(
        &self,
        config: &LlmConfig,
        messages: &[ChatMessage],
        tools: &[Value],
        cancel: CancellationToken,
    ) -> Result<LlmToolResponse> {
        if cancel.is_cancelled() {
            anyhow::bail!("Cancelled");
        }

        let tools_opt = if tools.is_empty() { None } else { Some(tools) };
        if anthropic::is_anthropic_endpoint(&config.base_url) {
            return crate::anthropic_run::tools_with_fallback(
                self, config, messages, tools_opt, &cancel,
            )
            .await;
        }

        let resp = match self
            .send_chat_request(config, messages, false, tools_opt, &cancel)
            .await
        {
            Ok(r) => r,
            Err(err) => {
                if cancel.is_cancelled() {
                    return Err(err);
                }
                if let Some(fb) = fallback_config(config) {
                    warn!(
                        "Primary model `{}` failed ({err:#}); falling back to `{}`",
                        config.model, fb.model
                    );
                    self.send_chat_request(&fb, messages, false, tools_opt, &cancel)
                        .await?
                } else {
                    return Err(err);
                }
            }
        };
        let Some(resp) = resp else {
            anyhow::bail!("Cancelled");
        };

        let parsed: OpenAiFullResponse = tokio::select! {
            _ = cancel.cancelled() => anyhow::bail!("Cancelled"),
            res = tokio::time::timeout(BODY_TIMEOUT, resp.json()) => match res {
                Ok(parsed) => parsed.context("Failed to deserialize LLM tool response")?,
                Err(_) => anyhow::bail!(
                    "LLM response body timed out after {}s",
                    BODY_TIMEOUT.as_secs()
                ),
            },
        };

        let usage_pair = parsed
            .usage
            .as_ref()
            .map(|u| (u.prompt_tokens, u.completion_tokens));
        let first = parsed
            .choices
            .into_iter()
            .next()
            .context("LLM returned empty choices")?;

        let content = first.message.content.unwrap_or_default();
        let (prompt_tokens, completion_tokens) = usage_pair
            .filter(|(p, c)| *p > 0 || *c > 0)
            .unwrap_or_else(|| estimate_usage(&content, messages));
        Ok(LlmToolResponse {
            content,
            reasoning_content: first.message.reasoning_content.unwrap_or_default(),
            tool_calls: first.message.tool_calls.unwrap_or_default(),
            prompt_tokens,
            completion_tokens,
            finish_reason: first.finish_reason,
        })
    }

    /// Streaming chat completion with Tool Calling & reasoning_content support for Agent mode.
    pub async fn stream_chat_with_tools_cancellable<F>(
        &self,
        config: &LlmConfig,
        messages: &[ChatMessage],
        tools: &[Value],
        cancel: CancellationToken,
        mut on_delta: F,
    ) -> Result<LlmToolResponse>
    where
        F: FnMut(StreamDelta) + Send,
    {
        if cancel.is_cancelled() {
            anyhow::bail!("Cancelled");
        }

        let tools_opt = if tools.is_empty() { None } else { Some(tools) };
        if anthropic::is_anthropic_endpoint(&config.base_url) {
            return crate::anthropic_run::tools_stream_fallback(
                self, config, messages, tools_opt, &cancel, on_delta,
            )
            .await;
        }

        for stream_attempt in 0..=1u8 {
            let resp = self
                .send_stream_request_with_fallback(config, messages, tools_opt, &cancel)
                .await?;
            let mut saw_delta = false;
            match consume_tool_sse_stream(resp, &cancel, |delta| {
                saw_delta = true;
                on_delta(delta);
            })
            .await
            {
                Ok(result) => {
                    let (prompt_tokens, completion_tokens) = result
                        .usage
                        .filter(|(p, c)| *p > 0 || *c > 0)
                        .unwrap_or_else(|| estimate_usage(&result.content, messages));
                    return Ok(LlmToolResponse {
                        content: result.content,
                        reasoning_content: result.reasoning_content,
                        tool_calls: result.tool_calls,
                        prompt_tokens,
                        completion_tokens,
                        finish_reason: result.finish_reason,
                    });
                }
                Err(err) if !saw_delta && stream_attempt == 0 && !cancel.is_cancelled() => {
                    warn!("LLM stream failed before first delta ({err:#}); retrying once");
                    tokio::select! {
                        _ = cancel.cancelled() => anyhow::bail!("Cancelled"),
                        _ = tokio::time::sleep(Duration::from_secs(1)) => continue,
                    }
                }
                Err(err) => return Err(err),
            }
        }
        anyhow::bail!("LLM stream exhausted retries")
    }

    async fn send_stream_request_with_fallback(
        &self,
        config: &LlmConfig,
        messages: &[ChatMessage],
        tools_opt: Option<&[Value]>,
        cancel: &CancellationToken,
    ) -> Result<reqwest::Response> {
        match self
            .send_chat_request(config, messages, true, tools_opt, cancel)
            .await
        {
            Ok(Some(r)) => Ok(r),
            Ok(None) => anyhow::bail!("Cancelled"),
            Err(err) => {
                if cancel.is_cancelled() {
                    return Err(err);
                }
                if let Some(fb) = fallback_config(config) {
                    warn!(
                        "Primary model `{}` failed ({err:#}); falling back to `{}`",
                        config.model, fb.model
                    );
                    match self
                        .send_chat_request(&fb, messages, true, tools_opt, cancel)
                        .await?
                    {
                        Some(r) => Ok(r),
                        None => anyhow::bail!("Cancelled"),
                    }
                } else {
                    Err(err)
                }
            }
        }
    }

    pub(crate) async fn send_chat_request(
        &self,
        config: &LlmConfig,
        messages: &[ChatMessage],
        stream: bool,
        tools: Option<&[Value]>,
        cancel: &CancellationToken,
    ) -> Result<Option<reqwest::Response>> {
        crate::openai_http::send_chat_request(self, config, messages, stream, tools, cancel).await
    }
}
