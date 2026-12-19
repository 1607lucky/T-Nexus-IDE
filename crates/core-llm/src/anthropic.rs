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
                anth_msgs.push(convert_user_message(msg));
            }
            ChatRole::Assistant => {
                anth_msgs.push(convert_assistant_message(msg));
            }
            ChatRole::Tool => {
                let id = msg.tool_call_id.clone().unwrap_or_default();
                anth_msgs.push(json!({
                    "role": "user",
                    "content": [{ "type": "tool_result", "tool_use_id": id, "content": msg.content }]
                }));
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
        body["system"] = json!(system_parts.join("\n\n"));
    }
    if let Some(tool_defs) = tools.filter(|t| !t.is_empty()) {
        body["tools"] = Value::Array(convert_tools(tool_defs));
    }
    body
}

fn convert_user_message(msg: &ChatMessage) -> Value {
    let Some(imgs) = msg.images.as_ref().filter(|list| !list.is_empty()) else {
        return json!({ "role": "user", "content": msg.content });
    };
    let mut blocks = Vec::with_capacity(imgs.len() + 1);
    for data_url in imgs {
        if let Some((media_type, data)) = parse_data_url(data_url) {
            blocks.push(json!({
                "type": "image",
                "source": { "type": "base64", "media_type": media_type, "data": data }
            }));
        }
    }
    blocks.push(json!({ "type": "text", "text": msg.content }));
    json!({ "role": "user", "content": blocks })
}

fn parse_data_url(url: &str) -> Option<(&str, &str)> {
    let rest = url.strip_prefix("data:")?;
    let (meta, data) = rest.split_once(',')?;
    let media_type = meta.strip_suffix(";base64")?;
    Some((media_type, data))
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
    let payload = build_anthropic_payload(&config.model, messages, tools, true);

    let Some(resp) =
        send_with_retry(http, &endpoint, config.api_key.trim(), &payload, cancel).await?
    else {
        anyhow::bail!("Cancelled");
    };
    consume_anthropic_sse(resp, cancel, &mut on_delta).await
}

async fn send_with_retry(
    http: &Client,
    endpoint: &str,
    api_key: &str,
    payload: &Value,
    cancel: &CancellationToken,
) -> Result<Option<reqwest::Response>> {
    for attempt in 0..=MAX_TRANSIENT_RETRIES {
        let req = http
            .post(endpoint)
            .header("x-api-key", api_key)
            .header("anthropic-version", ANTHROPIC_VERSION)
            .json(payload);
        let resp = tokio::select! {
            _ = cancel.cancelled() => return Ok(None),
            res = req.send() => res.with_context(|| format!("Failed to reach Anthropic endpoint: {endpoint}"))?,
        };
        let status = resp.status();
        if status.is_success() {
            return Ok(Some(resp));
        }
        let retry_after = parse_retry_after(&resp);
        let body = resp.text().await.unwrap_or_default();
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
            },
            ChatMessage {
                role: ChatRole::User,
                content: "Hi".to_string(),
                tool_call_id: None,
                tool_calls: None,
                images: Some(vec!["data:image/png;base64,QUFB".to_string()]),
            },
        ];
        let tools = vec![json!({
            "type": "function",
            "function": { "name": "read_file", "description": "Read", "parameters": { "type": "object" } }
        })];
        let body = build_anthropic_payload("claude-sonnet-4-20250514", &msgs, Some(&tools), true);
        assert_eq!(body["system"], "Be helpful.");
        assert_eq!(body["tools"][0]["name"], "read_file");
        assert!(body["tools"][0].get("input_schema").is_some());
        assert_eq!(body["messages"][0]["content"][0]["type"], "image");
        assert_eq!(
            body["messages"][0]["content"][0]["source"]["media_type"],
            "image/png"
        );
    }
}
