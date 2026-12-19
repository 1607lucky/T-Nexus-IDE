mod anthropic;
mod anthropic_sse;
mod openai_payload;
mod redact;
mod retry;
mod stream_tools;

use anyhow::{Context, Result};
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tnexus_protocol::{ChatMessage, LlmConfig, ToolCall};
use tokio_util::sync::CancellationToken;
use tracing::warn;

use crate::openai_payload::{client_for_config, fallback_config, serialize_openai_messages};
use crate::redact::redact_messages;
use crate::retry::{
    compute_retry_delay, is_retryable_status, parse_retry_after, MAX_TRANSIENT_RETRIES,
};
use crate::stream_tools::consume_tool_sse_stream;

pub use crate::stream_tools::StreamDelta;

#[derive(Debug, Serialize)]
struct OpenAiChatRequest<'a> {
    model: &'a str,
    messages: Vec<Value>,
    stream: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    tools: Option<&'a [Value]>,
}

#[derive(Debug, Deserialize)]
struct OpenAiFullResponse {
    choices: Vec<OpenAiFullChoice>,
}

#[derive(Debug, Deserialize)]
struct OpenAiFullChoice {
    message: OpenAiFullMessage,
}

#[derive(Debug, Deserialize)]
struct OpenAiFullMessage {
    #[serde(default)]
    content: Option<String>,
    #[serde(default)]
    tool_calls: Option<Vec<ToolCall>>,
}

#[derive(Debug, Clone)]
pub struct LlmToolResponse {
    pub content: String,
    pub tool_calls: Vec<ToolCall>,
}

/// OpenAI-compatible LLM client (works with OpenAI, DeepSeek, Ollama, vLLM, etc.)
pub struct LlmClient {
    http: Client,
}

impl Default for LlmClient {
    fn default() -> Self {
        Self::new()
    }
}

impl LlmClient {
    pub fn new() -> Self {
        Self {
            http: Client::new(),
        }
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
            let client = client_for_config(&self.http, config)?;
            let _ = anthropic::stream_messages(&client, config, messages, None, &cancel, |d| {
                if let StreamDelta::Text(text) = d {
                    on_delta(text);
                }
            })
            .await?;
            return Ok(());
        }

        let resp = self
            .send_chat_request(config, messages, true, None, &cancel)
            .await?;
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
            let client = client_for_config(&self.http, config)?;
            let (content, tool_calls) =
                anthropic::stream_messages(&client, config, messages, tools_opt, &cancel, |_| {})
                    .await?;
            return Ok(LlmToolResponse {
                content,
                tool_calls,
            });
        }

        let resp = self
            .send_chat_request(config, messages, false, tools_opt, &cancel)
            .await?;
        let Some(resp) = resp else {
            anyhow::bail!("Cancelled");
        };

        let parsed: OpenAiFullResponse = tokio::select! {
            _ = cancel.cancelled() => anyhow::bail!("Cancelled"),
            res = resp.json() => res.context("Failed to deserialize LLM tool response")?,
        };

        let first = parsed
            .choices
            .into_iter()
            .next()
            .context("LLM returned empty choices")?;

        Ok(LlmToolResponse {
            content: first.message.content.unwrap_or_default(),
            tool_calls: first.message.tool_calls.unwrap_or_default(),
        })
    }

    /// Streaming chat completion with Tool Calling & reasoning_content support for Agent mode.
    pub async fn stream_chat_with_tools_cancellable<F>(
        &self,
        config: &LlmConfig,
        messages: &[ChatMessage],
        tools: &[Value],
        cancel: CancellationToken,
        on_delta: F,
    ) -> Result<LlmToolResponse>
    where
        F: FnMut(StreamDelta) + Send,
    {
        if cancel.is_cancelled() {
            anyhow::bail!("Cancelled");
        }

        let tools_opt = if tools.is_empty() { None } else { Some(tools) };
        if anthropic::is_anthropic_endpoint(&config.base_url) {
            let client = client_for_config(&self.http, config)?;
            let (content, tool_calls) =
                anthropic::stream_messages(&client, config, messages, tools_opt, &cancel, on_delta)
                    .await?;
            return Ok(LlmToolResponse {
                content,
                tool_calls,
            });
        }

        let resp = match self
            .send_chat_request(config, messages, true, tools_opt, &cancel)
            .await
        {
            Ok(Some(r)) => r,
            Ok(None) => anyhow::bail!("Cancelled"),
            Err(err) => {
                if let Some(fb) = fallback_config(config) {
                    warn!(
                        "Primary model `{}` failed ({err:#}); falling back to `{}`",
                        config.model, fb.model
                    );
                    match self
                        .send_chat_request(&fb, messages, true, tools_opt, &cancel)
                        .await?
                    {
                        Some(r) => r,
                        None => anyhow::bail!("Cancelled"),
                    }
                } else {
                    return Err(err);
                }
            }
        };

        let (content, tool_calls) = consume_tool_sse_stream(resp, &cancel, on_delta).await?;
        Ok(LlmToolResponse {
            content,
            tool_calls,
        })
    }

    async fn send_chat_request(
        &self,
        config: &LlmConfig,
        messages: &[ChatMessage],
        stream: bool,
        tools: Option<&[Value]>,
        cancel: &CancellationToken,
    ) -> Result<Option<reqwest::Response>> {
        let endpoint = format!("{}/chat/completions", config.base_url.trim_end_matches('/'));
        let sanitized = redact_messages(messages);
        let payload = OpenAiChatRequest {
            model: &config.model,
            messages: serialize_openai_messages(&sanitized),
            stream,
            tools,
        };

        let client = client_for_config(&self.http, config)?;
        for attempt in 0..=MAX_TRANSIENT_RETRIES {
            let mut req = client.post(&endpoint).json(&payload);
            if !config.api_key.trim().is_empty() {
                req = req.bearer_auth(config.api_key.trim());
            }
            if let Some(headers) = &config.extra_headers {
                for (k, v) in headers {
                    req = req.header(k.as_str(), v.as_str());
                }
            }

            let resp = tokio::select! {
                _ = cancel.cancelled() => return Ok(None),
                res = req.send() => res.with_context(|| format!("Failed to reach LLM endpoint: {endpoint}"))?,
            };

            let status = resp.status();
            if status.is_success() {
                return Ok(Some(resp));
            }

            let retry_after = parse_retry_after(&resp);
            let body = resp.text().await.unwrap_or_default();

            if is_retryable_status(status) && attempt < MAX_TRANSIENT_RETRIES {
                let delay = compute_retry_delay(attempt, retry_after);
                warn!(
                    "LLM returned {status} (attempt {}/{}), retrying in {}ms",
                    attempt + 1,
                    MAX_TRANSIENT_RETRIES,
                    delay.as_millis()
                );
                tokio::select! {
                    _ = cancel.cancelled() => return Ok(None),
                    _ = tokio::time::sleep(delay) => continue,
                }
            }

            anyhow::bail!("LLM request failed ({status}): {body}");
        }

        anyhow::bail!("LLM request exhausted retries")
    }
}
