use std::collections::HashMap;

use anyhow::{Context, Result};
use reqwest::Client;
use serde_json::{json, Value};
use tnexus_protocol::{ChatMessage, ChatRole, LlmConfig};
use tokio_util::sync::CancellationToken;
use tracing::warn;

use crate::anthropic_sse::{consume_anthropic_sse, AnthropicStreamResult};
use crate::redact::redact_messages;
use crate::retry::{
    compute_retry_delay, is_retryable_status, parse_retry_after, MAX_TRANSIENT_RETRIES,
};
use crate::stream_tools::StreamDelta;
use crate::{BODY_TIMEOUT, RESPONSE_TIMEOUT};

const ANTHROPIC_VERSION: &str = "2023-06-01";
const DEFAULT_MAX_TOKENS: u32 = 16_384;
const MAX_MODE_TOKENS: u32 = 32_768;

fn thinking_budget_for_effort(effort: &str) -> u32 {
    match effort.trim().to_ascii_lowercase().as_str() {
        "low" => 4_096,
        "medium" => 10_240,
        "high" | "xhigh" | "max" => 16_384,
        _ => 8_192,
    }
}

pub fn is_anthropic_endpoint(base_url: &str) -> bool {
    let lower = base_url.trim().to_ascii_lowercase();
    lower.contains("api.anthropic.com") || lower.ends_with("/messages")
}

#[cfg(test)]
pub fn build_anthropic_payload(
    model: &str,
    messages: &[ChatMessage],
    tools: Option<&[Value]>,
    stream: bool,
) -> Value {
    build_anthropic_payload_with_sigs(model, messages, tools, stream, &HashMap::new())
}

pub fn build_anthropic_payload_with_sigs(
    model: &str,
    messages: &[ChatMessage],
    tools: Option<&[Value]>,
    stream: bool,
    sigs: &HashMap<String, String>,
) -> Value {
    let sanitized = redact_messages(messages);
    let mut system_parts = Vec::new();
    let mut anth_msgs = Vec::new();

    for msg in &sanitized {
        match msg.role {
            ChatRole::System => {
                if !msg.content.trim().is_empty() {
                    system_parts.push(msg.content.clone());
                }
            }
            ChatRole::User => {
                push_user_blocks(&mut anth_msgs, user_message_blocks(msg));
            }
            ChatRole::Assistant => {
                anth_msgs.push(convert_assistant_message(msg, sigs));
            }
            ChatRole::Tool => {
                let id = msg.tool_call_id.clone().unwrap_or_default();
                let content = convert_tool_result_content(&msg.content);
                push_user_blocks(
                    &mut anth_msgs,
                    vec![json!({ "type": "tool_result", "tool_use_id": id, "content": content })],
                );
            }
        }
    }

    mark_last_user_cache_breakpoint(&mut anth_msgs);
    let mut body = json!({
        "model": model,
        "max_tokens": DEFAULT_MAX_TOKENS,
        "stream": stream,
        "messages": anth_msgs,
    });
    if !system_parts.is_empty() {
        body["system"] = json!([{
            "type": "text",
            "text": system_parts.join("\n\n"),
            "cache_control": { "type": "ephemeral" }
        }]);
    }
    if let Some(tool_defs) = tools.filter(|t| !t.is_empty()) {
        let mut converted = convert_tools(tool_defs);
        if let Some(last) = converted.last_mut().and_then(Value::as_object_mut) {
            last.insert("cache_control".into(), json!({ "type": "ephemeral" }));
        }
        body["tools"] = Value::Array(converted);
    }
    body
}

fn mark_last_user_cache_breakpoint(anth_msgs: &mut [Value]) {
    let Some(last_user) = anth_msgs
        .iter_mut()
        .rev()
        .find(|m| m.get("role").and_then(Value::as_str) == Some("user"))
    else {
        return;
    };
    let Some(blocks) = last_user.get_mut("content").and_then(Value::as_array_mut) else {
        return;
    };
    let target = blocks.iter_mut().rev().find(|b| {
        b.get("type").and_then(Value::as_str) != Some("text")
            || !b
                .get("text")
                .and_then(Value::as_str)
                .unwrap_or("")
                .is_empty()
    });
    if let Some(obj) = target.and_then(Value::as_object_mut) {
        obj.insert("cache_control".into(), json!({ "type": "ephemeral" }));
    }
}

fn user_message_blocks(msg: &ChatMessage) -> Vec<Value> {
    let mut blocks = Vec::new();
    if let Some(imgs) = msg.images.as_ref() {
        for data_url in imgs {
            if let Some((media_type, data)) = parse_data_url(data_url) {
                blocks.push(json!({
                    "type": "image",
                    "source": { "type": "base64", "media_type": media_type, "data": data }
                }));
            }
        }
    }
    blocks.push(json!({ "type": "text", "text": msg.content }));
    blocks
}

fn push_user_blocks(anth_msgs: &mut Vec<Value>, mut blocks: Vec<Value>) {
    if let Some(last) = anth_msgs.last_mut() {
        if last.get("role").and_then(Value::as_str) == Some("user") {
            if let Some(arr) = last.get_mut("content").and_then(Value::as_array_mut) {
                arr.append(&mut blocks);
                return;
            }
            if let Some(text) = last.get("content").and_then(Value::as_str) {
                let mut merged = vec![json!({ "type": "text", "text": text })];
                merged.append(&mut blocks);
                last["content"] = Value::Array(merged);
                return;
            }
        }
    }
    anth_msgs.push(json!({ "role": "user", "content": blocks }));
}

fn parse_data_url(url: &str) -> Option<(&str, &str)> {
    let rest = url.strip_prefix("data:")?;
    let (meta, data) = rest.split_once(',')?;
    let media_type = meta.strip_suffix(";base64")?;
    Some((media_type, data))
}

fn convert_tool_result_content(raw: &str) -> Value {
    if let Some((header, data_url)) = raw.split_once('\n') {
        if header.starts_with("IMAGE:") {
            if let Some((media_type, data)) = parse_data_url(data_url.trim()) {
                return json!([
                    { "type": "text", "text": header },
                    { "type": "image", "source": { "type": "base64", "media_type": media_type, "data": data } }
                ]);
            }
        }
    }
    json!(raw)
}

fn convert_assistant_message(msg: &ChatMessage, sigs: &HashMap<String, String>) -> Value {
    let mut blocks = Vec::new();
    if let (Some(thinking), Some(sig)) = (
        msg.reasoning_content.as_deref().filter(|s| !s.is_empty()),
        msg.tool_calls
            .as_ref()
            .and_then(|calls| calls.first())
            .and_then(|tc| sigs.get(&tc.id)),
    ) {
        blocks.push(json!({ "type": "thinking", "thinking": thinking, "signature": sig }));
    }
    if !msg.content.is_empty() {
        blocks.push(json!({ "type": "text", "text": msg.content }));
    }
    if let Some(calls) = &msg.tool_calls {
        for tc in calls {
            let input: Value = serde_json::from_str(&tc.function.arguments).unwrap_or(json!({}));
            blocks.push(json!({
                "type": "tool_use",
                "id": tc.id,
                "name": tc.function.name,
                "input": input,
            }));
        }
    }
    if blocks.is_empty() {
        blocks.push(json!({ "type": "text", "text": "" }));
    }
    json!({ "role": "assistant", "content": blocks })
}

fn convert_tools(openai_tools: &[Value]) -> Vec<Value> {
    openai_tools
        .iter()
        .filter_map(|t| {
            let func = t.get("function")?;
            let name = func.get("name")?.as_str()?;
            let desc = func
                .get("description")
                .and_then(Value::as_str)
                .unwrap_or("");
            let schema = func
                .get("parameters")
                .cloned()
                .unwrap_or_else(|| json!({ "type": "object", "properties": {} }));
            Some(json!({ "name": name, "description": desc, "input_schema": schema }))
        })
        .collect()
}

fn can_enable_thinking(messages: &[ChatMessage], sigs: &HashMap<String, String>) -> bool {
    let last_tool_assistant = messages
        .iter()
        .rev()
        .take_while(|m| !matches!(m.role, ChatRole::User))
        .find(|m| {
            matches!(m.role, ChatRole::Assistant)
                && m.tool_calls.as_ref().is_some_and(|c| !c.is_empty())
        });
    let Some(assistant) = last_tool_assistant else {
        return true;
    };
    assistant
        .reasoning_content
        .as_deref()
        .is_some_and(|s| !s.is_empty())
        && assistant
            .tool_calls
            .as_ref()
            .and_then(|c| c.first())
            .is_some_and(|tc| sigs.contains_key(&tc.id))
}

pub async fn stream_messages<F>(
    llm: &crate::LlmClient,
    config: &LlmConfig,
    messages: &[ChatMessage],
    tools: Option<&[Value]>,
    cancel: &CancellationToken,
    mut on_delta: F,
) -> Result<AnthropicStreamResult>
where
    F: FnMut(StreamDelta) + Send,
{
    let sigs = llm.snapshot_thinking_sigs();
    let base = config.base_url.trim().trim_end_matches('/');
    let endpoint = if base.ends_with("/messages") {
        base.to_string()
    } else {
        format!("{base}/messages")
    };
    let mut payload =
        build_anthropic_payload_with_sigs(&config.model, messages, tools, true, &sigs);
    if let Some(max_tokens) = config.max_tokens {
        payload["max_tokens"] = json!(max_tokens);
    } else if config.max_mode == Some(true) {
        payload["max_tokens"] = json!(MAX_MODE_TOKENS);
    }
    if let Some(effort) = config
        .reasoning_effort
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .filter(|_| can_enable_thinking(messages, &sigs))
    {
        let budget = thinking_budget_for_effort(effort);
        payload["thinking"] = json!({ "type": "enabled", "budget_tokens": budget });
        let cur = payload["max_tokens"]
            .as_u64()
            .unwrap_or(u64::from(DEFAULT_MAX_TOKENS));
        if cur <= u64::from(budget) {
            payload["max_tokens"] = json!(budget + 8_192);
        }
    } else if let Some(temp) = config.temperature {
        payload["temperature"] = json!(temp);
    }

    let client = crate::openai_payload::client_for_config(&llm.http, config)?;
    let Some(resp) = send_with_retry(&client, &endpoint, config, &payload, cancel).await? else {
        anyhow::bail!("Cancelled");
    };
    consume_anthropic_sse(resp, cancel, &mut on_delta).await
}

async fn send_with_retry(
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
        let resp = tokio::select! {
            _ = cancel.cancelled() => return Ok(None),
            res = tokio::time::timeout(RESPONSE_TIMEOUT, req.send()) => match res {
                Ok(sent) => sent.with_context(|| format!("Failed to reach Anthropic endpoint: {endpoint}"))?,
                Err(_) => anyhow::bail!(
                    "Anthropic request timed out after {}s waiting for response: {endpoint}",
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
        if (is_retryable_status(status) || status.as_u16() == 529)
            && attempt < MAX_TRANSIENT_RETRIES
        {
            let delay = compute_retry_delay(attempt, retry_after);
            warn!(
                "Anthropic returned {status} (attempt {}/{}), retrying in {}ms",
                attempt + 1,
                MAX_TRANSIENT_RETRIES,
                delay.as_millis()
            );
            tokio::select! {
                _ = cancel.cancelled() => return Ok(None),
                _ = tokio::time::sleep(delay) => continue,
            }
        }
        anyhow::bail!("Anthropic request failed ({status}): {body}");
    }
    anyhow::bail!("Anthropic request exhausted retries")
}

#[cfg(test)]
#[path = "anthropic_tests.rs"]
mod tests;
