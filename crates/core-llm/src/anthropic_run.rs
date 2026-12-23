use anyhow::Result;
use serde_json::Value;
use tnexus_protocol::{ChatMessage, LlmConfig};
use tokio_util::sync::CancellationToken;
use tracing::warn;

use crate::anthropic;
use crate::openai_payload::fallback_config;
use crate::stream_tools::StreamDelta;
use crate::{estimate_usage, LlmClient, LlmToolResponse};

pub async fn stream_chat<F>(
    llm: &LlmClient,
    config: &LlmConfig,
    messages: &[ChatMessage],
    cancel: &CancellationToken,
    on_delta: &mut F,
) -> Result<()>
where
    F: FnMut(String) + Send,
{
    anthropic::stream_messages(llm, config, messages, None, cancel, |d| {
        if let StreamDelta::Text(text) = d {
            on_delta(text);
        }
    })
    .await?;
    Ok(())
}

pub async fn tools_with_fallback(
    llm: &LlmClient,
    config: &LlmConfig,
    messages: &[ChatMessage],
    tools: Option<&[Value]>,
    cancel: &CancellationToken,
) -> Result<LlmToolResponse> {
    tools_stream_fallback(llm, config, messages, tools, cancel, |_| {}).await
}

pub async fn tools_stream_fallback<F>(
    llm: &LlmClient,
    config: &LlmConfig,
    messages: &[ChatMessage],
    tools: Option<&[Value]>,
    cancel: &CancellationToken,
    mut on_delta: F,
) -> Result<LlmToolResponse>
where
    F: FnMut(StreamDelta) + Send,
{
    match tool_once(llm, config, messages, tools, cancel, &mut on_delta).await {
        Ok(resp) => Ok(resp),
        Err(err) => {
            if cancel.is_cancelled() {
                return Err(err);
            }
            let Some(fb) = fallback_config(config) else {
                return Err(err);
            };
            warn!(
                "Primary model `{}` failed ({err:#}); falling back to `{}`",
                config.model, fb.model
            );
            tool_once(llm, &fb, messages, tools, cancel, &mut on_delta).await
        }
    }
}

async fn tool_once<F>(
    llm: &LlmClient,
    config: &LlmConfig,
    messages: &[ChatMessage],
    tools: Option<&[Value]>,
    cancel: &CancellationToken,
    on_delta: &mut F,
) -> Result<LlmToolResponse>
where
    F: FnMut(StreamDelta) + Send,
{
    let res = anthropic::stream_messages(llm, config, messages, tools, cancel, on_delta).await?;
    if let (Some(sig), Some(first)) = (&res.thinking_signature, res.tool_calls.first()) {
        llm.remember_thinking_sig(&first.id, sig);
    }
    let (est_prompt, est_completion) = estimate_usage(&res.content, messages);
    Ok(LlmToolResponse {
        content: res.content,
        reasoning_content: res.reasoning_content,
        tool_calls: res.tool_calls,
        prompt_tokens: if res.prompt_tokens > 0 {
            res.prompt_tokens
        } else {
            est_prompt
        },
        completion_tokens: if res.completion_tokens > 0 {
            res.completion_tokens
        } else {
            est_completion
        },
        finish_reason: res.finish_reason,
    })
}
