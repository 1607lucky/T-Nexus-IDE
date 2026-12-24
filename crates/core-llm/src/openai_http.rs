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
    compute_retry_delay, is_retryable_status, is_retryable_transport_error, parse_retry_after,
    MAX_TRANSIENT_RETRIES,
};
use crate::{LlmClient, BODY_TIMEOUT, RESPONSE_TIMEOUT};

enum AttemptOutcome {
    Response(reqwest::Response),
    Cancelled,
    Retry(std::time::Duration),
}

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
        let req = build_request(&client, &endpoint, config, &payload);
        match send_attempt(req, &endpoint, attempt, cancel).await? {
            AttemptOutcome::Response(resp) => return Ok(Some(resp)),
            AttemptOutcome::Cancelled => return Ok(None),
            AttemptOutcome::Retry(delay) => {
                if !sleep_or_cancel(delay, cancel).await {
                    return Ok(None);
                }
            }
        }
    }

    anyhow::bail!("LLM request exhausted retries")
}

fn build_request(
    client: &reqwest::Client,
    endpoint: &str,
    config: &LlmConfig,
    payload: &OpenAiChatRequest<'_>,
) -> reqwest::RequestBuilder {
    let mut req = client.post(endpoint).json(payload);
    if !config.api_key.trim().is_empty() {
        req = req.bearer_auth(config.api_key.trim());
    }
    if let Some(headers) = &config.extra_headers {
        for (k, v) in headers {
            req = req.header(k.as_str(), v.as_str());
        }
    }
    req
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
                "LLM transport error (attempt {}/{}): {err:#}; retrying in {}ms",
                attempt + 1,
                MAX_TRANSIENT_RETRIES,
                delay.as_millis()
            );
            return Ok(AttemptOutcome::Retry(delay));
        }
        Ok(Err(err)) => {
            warn!("LLM transport error (exhausted): {err:#}");
            return Err(err).with_context(|| format!("Failed to reach LLM endpoint: {endpoint}"));
        }
        Err(_) if attempt < MAX_TRANSIENT_RETRIES => {
            let delay = compute_retry_delay(attempt, None);
            warn!(
                "LLM response timeout after {}s (attempt {}/{}), retrying in {}ms",
                RESPONSE_TIMEOUT.as_secs(),
                attempt + 1,
                MAX_TRANSIENT_RETRIES,
                delay.as_millis()
            );
            return Ok(AttemptOutcome::Retry(delay));
        }
        Err(_) => {
            anyhow::bail!(
                "LLM request timed out after {}s waiting for response: {endpoint}",
                RESPONSE_TIMEOUT.as_secs()
            );
        }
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
    let body = read_error_body(resp, cancel).await;
    if is_retryable_status(status) && attempt < MAX_TRANSIENT_RETRIES {
        let delay = compute_retry_delay(attempt, retry_after);
        warn!(
            "LLM returned {status} (attempt {}/{}), retrying in {}ms",
            attempt + 1,
            MAX_TRANSIENT_RETRIES,
            delay.as_millis()
        );
        return Ok(AttemptOutcome::Retry(delay));
    }

    warn!("LLM request failed ({status}): {body}");
    anyhow::bail!("LLM request failed ({status}): {body}")
}

async fn read_error_body(resp: reqwest::Response, cancel: &CancellationToken) -> String {
    tokio::select! {
        _ = cancel.cancelled() => String::new(),
        res = tokio::time::timeout(BODY_TIMEOUT, resp.text()) => res
            .ok()
            .and_then(Result::ok)
            .unwrap_or_default(),
    }
}

async fn sleep_or_cancel(delay: std::time::Duration, cancel: &CancellationToken) -> bool {
    tokio::select! {
        _ = cancel.cancelled() => false,
        _ = tokio::time::sleep(delay) => true,
    }
}
