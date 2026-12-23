use anyhow::Result;
use serde_json::Value;
use tnexus_protocol::{ChatMessage, LlmConfig};
use tokio_util::sync::CancellationToken;
use tracing::warn;

use crate::anthropic;
use crate::openai_payload::{client_for_config, fallback_config};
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
    let client = client_for_config(&llm.http, config)?;
    anthropic::stream_messages(&client, config, messages, None, cancel, |d| {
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
    let client = client_for_config(&llm.http, config)?;
    let (content, tool_calls) =
        anthropic::stream_messages(&client, config, messages, tools, cancel, on_delta).await?;
    let (prompt_tokens, completion_tokens) = estimate_usage(&content, messages);
    Ok(LlmToolResponse {
        content,
        reasoning_content: String::new(),
        tool_calls,
        prompt_tokens,
        completion_tokens,
        finish_reason: None,
    })
}
