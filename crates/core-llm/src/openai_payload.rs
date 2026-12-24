use anyhow::{Context, Result};
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tnexus_protocol::{ChatMessage, LlmConfig, ToolCall};

#[derive(Debug, Serialize)]
pub struct StreamOptions {
    pub include_usage: bool,
}

#[derive(Debug, Serialize)]
pub struct OpenAiChatRequest<'a> {
    pub model: &'a str,
    pub messages: Vec<Value>,
    pub stream: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stream_options: Option<StreamOptions>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tools: Option<&'a [Value]>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub temperature: Option<f32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_tokens: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reasoning_effort: Option<&'a str>,
}

pub fn openai_extras(config: &LlmConfig) -> (Option<f32>, Option<u32>, Option<&str>) {
    let max_tokens = config.max_tokens.or_else(|| {
        if config.max_mode == Some(true) {
            Some(32_768)
        } else {
            None
        }
    });
    (
        config.temperature,
        max_tokens,
        config.reasoning_effort.as_deref(),
    )
}

#[derive(Debug, Deserialize)]
pub struct OpenAiFullResponse {
    pub choices: Vec<OpenAiFullChoice>,
    #[serde(default)]
    pub usage: Option<OpenAiUsage>,
}

#[derive(Debug, Deserialize)]
pub struct OpenAiUsage {
    #[serde(default)]
    pub prompt_tokens: u32,
    #[serde(default)]
    pub completion_tokens: u32,
}

#[derive(Debug, Deserialize)]
pub struct OpenAiFullChoice {
    pub message: OpenAiFullMessage,
    #[serde(default)]
    pub finish_reason: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct OpenAiFullMessage {
    #[serde(default)]
    pub content: Option<String>,
    #[serde(default)]
    pub reasoning_content: Option<String>,
    #[serde(default)]
    pub tool_calls: Option<Vec<ToolCall>>,
}

/// Builds a proxied `reqwest::Client` when `config.proxy_url` is configured, else clones `default`.
pub fn client_for_config(default: &Client, config: &LlmConfig) -> Result<Client> {
    let Some(proxy_url) = config
        .proxy_url
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    else {
        return Ok(default.clone());
    };
    let proxy = reqwest::Proxy::all(proxy_url)
        .with_context(|| format!("Invalid proxy_url: {proxy_url}"))?;
    Client::builder()
        .connect_timeout(crate::CONNECT_TIMEOUT)
        .pool_idle_timeout(crate::POOL_IDLE_TIMEOUT)
        .tcp_keepalive(crate::POOL_IDLE_TIMEOUT)
        .proxy(proxy)
        .build()
        .context("Failed to build proxied HTTP client")
}

/// Returns a cloned `LlmConfig` switched to `fallback_model` if configured and distinct.
pub fn fallback_config(config: &LlmConfig) -> Option<LlmConfig> {
    let fb = config.fallback_model.as_deref()?.trim();
    if fb.is_empty() || fb == config.model {
        return None;
    }
    let mut next = config.clone();
    next.model = fb.to_string();
    next.fallback_model = None;
    Some(next)
}

/// Converts `ChatMessage` slice into OpenAI JSON messages, expanding `images` into
/// multimodal `content` arrays while leaving text-only messages as plain strings.
pub fn serialize_openai_messages(messages: &[ChatMessage]) -> Vec<Value> {
    let mut out = Vec::with_capacity(messages.len());
    let mut deferred_images: Vec<Value> = Vec::new();
    for msg in messages {
        if !matches!(msg.role, tnexus_protocol::ChatRole::Tool) && !deferred_images.is_empty() {
            out.append(&mut deferred_images);
        }
        let image_tool = image_tool_payload(&msg.content);
        let mut obj = json!({ "role": msg.role });
        if let Some(imgs) = msg.images.as_ref().filter(|list| !list.is_empty()) {
            let mut parts = Vec::with_capacity(imgs.len() + 1);
            parts.push(json!({ "type": "text", "text": msg.content }));
            for url in imgs {
                parts.push(json!({ "type": "image_url", "image_url": { "url": url } }));
            }
            obj["content"] = Value::Array(parts);
        } else if let Some((header, _)) = image_tool {
            obj["content"] = json!(format!(
                "{header}\n[Image content attached in the following user message]"
            ));
        } else {
            obj["content"] = json!(msg.content);
        }
        if let Some(id) = &msg.tool_call_id {
            obj["tool_call_id"] = json!(id);
        }
        if let Some(calls) = &msg.tool_calls {
            obj["tool_calls"] = json!(calls);
        }
        if let Some(reasoning) = msg.reasoning_content.as_deref().filter(|s| !s.is_empty()) {
            obj["reasoning_content"] = json!(reasoning);
        }
        out.push(obj);
        if let Some((header, data_url)) = image_tool {
            deferred_images.push(json!({
                "role": "user",
                "content": [
                    { "type": "text", "text": format!("Image returned by tool ({header}); inspect it:") },
                    { "type": "image_url", "image_url": { "url": data_url } }
                ]
            }));
        }
    }
    out.append(&mut deferred_images);
    out
}

fn image_tool_payload(content: &str) -> Option<(&str, &str)> {
    let (header, data_url) = content.split_once('\n')?;
    let data_url = data_url.trim();
    if !header.starts_with("IMAGE:") || !data_url.starts_with("data:image/") {
        return None;
    }
    Some((header, data_url))
}

#[cfg(test)]
mod tests {
    use super::*;
    use tnexus_protocol::ChatRole;

    #[test]
    fn serializes_text_and_multimodal_messages() {
        let msgs = vec![
            ChatMessage {
                role: ChatRole::User,
                content: "plain".to_string(),
                tool_call_id: None,
                tool_calls: None,
                images: None,
                reasoning_content: None,
            },
            ChatMessage {
                role: ChatRole::User,
                content: "check screenshot".to_string(),
                tool_call_id: None,
                tool_calls: None,
                images: Some(vec!["data:image/png;base64,AAAA".to_string()]),
                reasoning_content: None,
            },
        ];
        let out = serialize_openai_messages(&msgs);
        assert_eq!(out[0]["content"], "plain");
        assert!(out[1]["content"].is_array());
        assert_eq!(out[1]["content"][1]["type"], "image_url");
        assert_eq!(
            out[1]["content"][1]["image_url"]["url"],
            "data:image/png;base64,AAAA"
        );
    }

    #[test]
    fn serializes_reasoning_content_for_assistant_history() {
        let msgs = vec![ChatMessage {
            role: ChatRole::Assistant,
            content: "".to_string(),
            tool_call_id: None,
            tool_calls: Some(vec![ToolCall {
                id: "call_1".to_string(),
                call_type: "function".to_string(),
                function: tnexus_protocol::ToolCallFunction {
                    name: "read_file".to_string(),
                    arguments: "{}".to_string(),
                },
            }]),
            images: None,
            reasoning_content: Some("I should inspect the file first.".to_string()),
        }];
        let out = serialize_openai_messages(&msgs);
        assert_eq!(
            out[0]["reasoning_content"],
            "I should inspect the file first."
        );
        assert!(out[0].get("tool_calls").is_some());
    }

    #[test]
    fn attaches_openai_vision_context_after_image_tool_result() {
        let msgs = vec![ChatMessage {
            role: ChatRole::Tool,
            content: "IMAGE:shot.png\ndata:image/png;base64,AAAA".to_string(),
            tool_call_id: Some("call_1".to_string()),
            tool_calls: None,
            images: None,
            reasoning_content: None,
        }];
        let out = serialize_openai_messages(&msgs);
        assert_eq!(out.len(), 2);
        assert_eq!(out[0]["role"], "tool");
        assert!(!out[0]["content"].as_str().unwrap_or("").contains("base64"));
        assert_eq!(out[1]["role"], "user");
        assert_eq!(out[1]["content"][1]["type"], "image_url");
        assert_eq!(
            out[1]["content"][1]["image_url"]["url"],
            "data:image/png;base64,AAAA"
        );
    }
}
