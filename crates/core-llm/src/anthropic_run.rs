use anyhow::{Context, Result};
use reqwest::Client;
use serde_json::Value;
use tnexus_protocol::{ChatMessage, LlmConfig};
use tokio_util::sync::CancellationToken;
use tracing::warn;

use crate::anthropic;
use crate::openai_payload::fallback_config;
use crate::retry::{
    compute_retry_delay, is_retryable_status, is_retryable_transport_error, parse_retry_after,
    MAX_TRANSIENT_RETRIES,
};
use crate::stream_tools::StreamDelta;
use crate::{estimate_usage, LlmClient, LlmToolResponse, BODY_TIMEOUT, RESPONSE_TIMEOUT};

const ANTHROPIC_VERSION: &str = "2023-06-01";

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
    let mut res = None;
    for attempt in 0..=1u8 {
        let mut saw_delta = false;
        match anthropic::stream_messages(llm, config, messages, tools, cancel, |d| {
            saw_delta = true;
            on_delta(d);
        })
        .await
        {
            Ok(ok) => {
                res = Some(ok);
                break;
            }
            Err(err) if !saw_delta && attempt == 0 && !cancel.is_cancelled() => {
                warn!("Anthropic stream failed before first delta ({err:#}); retrying once");
                tokio::select! {
                    _ = cancel.cancelled() => anyhow::bail!("Cancelled"),
                    _ = tokio::time::sleep(std::time::Duration::from_secs(1)) => continue,
                }
            }
            Err(err) => return Err(err),
        }
    }
    let res = res.ok_or_else(|| anyhow::anyhow!("Anthropic stream exhausted retries"))?;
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

enum AttemptOutcome {
    Response(reqwest::Response),
    Cancelled,
    Retry(std::time::Duration),
}

pub(crate) async fn send_with_retry(
    http: &Client,
    endpoint: &str,
    config: &LlmConfig,
    payload: &Value,
    cancel: &CancellationToken,
) -> Result<Option<reqwest::Response>> {
    for attempt in 0..=MAX_TRANSIENT_RETRIES {
        let mut req = http
            .post(endpoint)
            .header("x-api-key", config.api_key.trim())
            .header("anthropic-version", ANTHROPIC_VERSION)
            .json(payload);
        if let Some(extra) = &config.extra_headers {
            for (k, v) in extra {
                req = req.header(k, v);
            }
        }
        match send_attempt(req, endpoint, attempt, cancel).await? {
            AttemptOutcome::Response(resp) => return Ok(Some(resp)),
            AttemptOutcome::Cancelled => return Ok(None),
            AttemptOutcome::Retry(delay) => {
                let cancelled = tokio::select! {
                    _ = cancel.cancelled() => true,
                    _ = tokio::time::sleep(delay) => false,
                };
                if cancelled {
                    return Ok(None);
                }
            }
        }
    }
    anyhow::bail!("Anthropic request exhausted retries")
}

async fn send_attempt(
    req: reqwest::RequestBuilder,
    endpoint: &str,
    attempt: u32,
    cancel: &CancellationToken,
) -> Result<AttemptOutcome> {
    let send_res = tokio::select! {
        _ = cancel.cancelled() => return Ok(AttemptOutcome::Cancelled),
        res = tokio::time::timeout(RESPONSE_TIMEOUT, req.send()) => res,
    };
    let resp = match send_res {
        Ok(Ok(sent)) => sent,
        Ok(Err(err)) if is_retryable_transport_error(&err) && attempt < MAX_TRANSIENT_RETRIES => {
            let delay = compute_retry_delay(attempt, None);
            warn!(
                "Anthropic transport error (attempt {}/{}): {err:#}; retrying",
                attempt + 1,
                MAX_TRANSIENT_RETRIES
            );
            return Ok(AttemptOutcome::Retry(delay));
        }
        Ok(Err(err)) => {
            return Err(err)
                .with_context(|| format!("Failed to reach Anthropic endpoint: {endpoint}"));
        }
        Err(_) if attempt < MAX_TRANSIENT_RETRIES => {
            let delay = compute_retry_delay(attempt, None);
            warn!(
                "Anthropic response timeout (attempt {}/{}), retrying",
                attempt + 1,
                MAX_TRANSIENT_RETRIES
            );
            return Ok(AttemptOutcome::Retry(delay));
        }
        Err(_) => anyhow::bail!(
            "Anthropic request timed out after {}s waiting for response: {endpoint}",
            RESPONSE_TIMEOUT.as_secs()
        ),
    };
    if resp.status().is_success() {
        return Ok(AttemptOutcome::Response(resp));
    }
    handle_http_error(resp, attempt, cancel).await
}

async fn handle_http_error(
    resp: reqwest::Response,
    attempt: u32,
    cancel: &CancellationToken,
) -> Result<AttemptOutcome> {
    let status = resp.status();
    let retry_after = parse_retry_after(&resp);
    let body = tokio::select! {
        _ = cancel.cancelled() => return Ok(AttemptOutcome::Cancelled),
        res = tokio::time::timeout(BODY_TIMEOUT, resp.text()) => res
            .ok()
            .and_then(Result::ok)
            .unwrap_or_default(),
    };
    if (is_retryable_status(status) || status.as_u16() == 529) && attempt < MAX_TRANSIENT_RETRIES {
        let delay = compute_retry_delay(attempt, retry_after);
        warn!(
            "Anthropic returned {status} (attempt {}/{}), retrying in {}ms",
            attempt + 1,
            MAX_TRANSIENT_RETRIES,
            delay.as_millis()
        );
        return Ok(AttemptOutcome::Retry(delay));
    }
    anyhow::bail!("Anthropic request failed ({status}): {body}")
}
