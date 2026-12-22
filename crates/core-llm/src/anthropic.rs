use anyhow::{Context, Result};
use reqwest::Client;
use serde_json::{json, Value};
use tnexus_protocol::{ChatMessage, ChatRole, LlmConfig, ToolCall};
use tokio_util::sync::CancellationToken;
use tracing::warn;

use crate::anthropic_sse::consume_anthropic_sse;
use crate::redact::redact_messages;
use crate::retry::{
    compute_retry_delay, is_retryable_status, parse_retry_after, MAX_TRANSIENT_RETRIES,
};
use crate::stream_tools::StreamDelta;
use crate::{BODY_TIMEOUT, RESPONSE_TIMEOUT};

const ANTHROPIC_VERSION: &str = "2023-06-01";
const DEFAULT_MAX_TOKENS: u32 = 8192;

pub fn is_anthropic_endpoint(base_url: &str) -> bool {
    let lower = base_url.trim().to_ascii_lowercase();
    lower.contains("api.anthropic.com") || lower.ends_with("/messages")
}

pub fn build_anthropic_payload(
    model: &str,
    messages: &[ChatMessage],
    tools: Option<&[Value]>,
    stream: bool,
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
                anth_msgs.push(convert_assistant_message(msg));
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

fn convert_assistant_message(msg: &ChatMessage) -> Value {
    let mut blocks = Vec::new();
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

pub async fn stream_messages<F>(
    http: &Client,
    config: &LlmConfig,
    messages: &[ChatMessage],
    tools: Option<&[Value]>,
    cancel: &CancellationToken,
    mut on_delta: F,
) -> Result<(String, Vec<ToolCall>)>
where
    F: FnMut(StreamDelta) + Send,
{
    let base = config.base_url.trim().trim_end_matches('/');
    let endpoint = if base.ends_with("/messages") {
        base.to_string()
    } else {
        format!("{base}/messages")
    };
    let mut payload = build_anthropic_payload(&config.model, messages, tools, true);
    if let Some(max_tokens) = config.max_tokens {
        payload["max_tokens"] = json!(max_tokens);
    } else if config.max_mode == Some(true) {
        payload["max_tokens"] = json!(16_384);
    }
    let thinking_enabled = config
        .reasoning_effort
        .as_deref()
        .is_some_and(|s| !s.trim().is_empty());
    if thinking_enabled {
        let budget = 4096u32;
        payload["thinking"] = json!({ "type": "enabled", "budget_tokens": budget });
        let cur = payload["max_tokens"]
            .as_u64()
            .unwrap_or(u64::from(DEFAULT_MAX_TOKENS));
        if cur <= u64::from(budget) {
            payload["max_tokens"] = json!(budget + 2048);
        }
    } else if let Some(temp) = config.temperature {
        payload["temperature"] = json!(temp);
    }

    let client = crate::openai_payload::client_for_config(http, config)?;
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
mod tests {
    use super::*;

    #[test]
    fn converts_messages_and_tools_to_anthropic_format() {
        let msgs = vec![
            ChatMessage {
                role: ChatRole::System,
                content: "Be helpful.".to_string(),
                tool_call_id: None,
                tool_calls: None,
                images: None,
                reasoning_content: None,
            },
            ChatMessage {
                role: ChatRole::User,
                content: "Hi".to_string(),
                tool_call_id: None,
                tool_calls: None,
                images: Some(vec!["data:image/png;base64,QUFB".to_string()]),
                reasoning_content: None,
            },
        ];
        let tools = vec![json!({
            "type": "function",
            "function": { "name": "read_file", "description": "Read", "parameters": { "type": "object" } }
        })];
        let body = build_anthropic_payload("claude-sonnet-4-20250514", &msgs, Some(&tools), true);
        assert_eq!(body["system"][0]["text"], "Be helpful.");
        assert_eq!(body["system"][0]["cache_control"]["type"], "ephemeral");
        assert_eq!(body["tools"][0]["name"], "read_file");
        assert_eq!(body["tools"][0]["cache_control"]["type"], "ephemeral");
        assert!(body["tools"][0].get("input_schema").is_some());
        assert_eq!(body["messages"][0]["content"][0]["type"], "image");
        assert_eq!(
            body["messages"][0]["content"][0]["source"]["media_type"],
            "image/png"
        );
    }

    #[test]
    fn merges_consecutive_tool_results_and_user_steer_into_single_user_turn() {
        let msgs = vec![
            ChatMessage {
                role: ChatRole::Tool,
                content: "out1".to_string(),
                tool_call_id: Some("t1".into()),
                tool_calls: None,
                images: None,
                reasoning_content: None,
            },
            ChatMessage {
                role: ChatRole::Tool,
                content: "out2".to_string(),
                tool_call_id: Some("t2".into()),
                tool_calls: None,
                images: None,
                reasoning_content: None,
            },
            ChatMessage {
                role: ChatRole::User,
                content: "steer".to_string(),
                tool_call_id: None,
                tool_calls: None,
                images: None,
                reasoning_content: None,
            },
        ];
        let body = build_anthropic_payload("claude-sonnet-4-20250514", &msgs, None, true);
        let list = body["messages"].as_array().expect("messages array");
        assert_eq!(list.len(), 1);
        assert_eq!(list[0]["role"], "user");
        let blocks = list[0]["content"].as_array().expect("content blocks");
        assert_eq!(blocks.len(), 3);
        assert_eq!(blocks[0]["type"], "tool_result");
        assert_eq!(blocks[1]["type"], "tool_result");
        assert_eq!(blocks[2]["type"], "text");
    }
}
