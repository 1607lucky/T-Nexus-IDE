use anyhow::{Context, Result};
use serde_json::Value;
use tnexus_protocol::{ChatMessage, LlmConfig};
use tokio_util::sync::CancellationToken;
use tracing::warn;

use crate::openai_payload::{
    client_for_config, openai_extras, serialize_openai_messages, OpenAiChatRequest, StreamOptions,
};
use crate::redact::redact_messages;
use crate::retry::{
    compute_retry_delay, is_retryable_status, parse_retry_after, MAX_TRANSIENT_RETRIES,
};
use crate::{LlmClient, BODY_TIMEOUT, RESPONSE_TIMEOUT};

pub async fn send_chat_request(
    llm: &LlmClient,
    config: &LlmConfig,
    messages: &[ChatMessage],
    stream: bool,
    tools: Option<&[Value]>,
    cancel: &CancellationToken,
) -> Result<Option<reqwest::Response>> {
    let base = config.base_url.trim().trim_end_matches('/');
    let endpoint = if base.ends_with("/chat/completions") {
        base.to_string()
    } else {
        format!("{base}/chat/completions")
    };
    let sanitized = redact_messages(messages);
    let (temperature, max_tokens, reasoning_effort) = openai_extras(config);
    let payload = OpenAiChatRequest {
        model: &config.model,
        messages: serialize_openai_messages(&sanitized),
        stream,
        stream_options: stream.then_some(StreamOptions {
            include_usage: true,
        }),
        tools,
        temperature,
        max_tokens,
        reasoning_effort,
    };

    let client = client_for_config(&llm.http, config)?;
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
            res = tokio::time::timeout(RESPONSE_TIMEOUT, req.send()) => match res {
                Ok(sent) => sent.with_context(|| format!("Failed to reach LLM endpoint: {endpoint}"))?,
                Err(_) => anyhow::bail!(
                    "LLM request timed out after {}s waiting for response: {endpoint}",
                    RESPONSE_TIMEOUT.as_secs()
                ),
            },
        };

        let status = resp.status();
        if status.is_success() {
            return Ok(Some(resp));
        }

        let retry_after = parse_retry_after(&resp);
        let body = tokio::select! {
            _ = cancel.cancelled() => return Ok(None),
            res = tokio::time::timeout(BODY_TIMEOUT, resp.text()) => res
                .ok()
                .and_then(Result::ok)
                .unwrap_or_default(),
        };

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
