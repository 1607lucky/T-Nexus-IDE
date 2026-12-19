use anyhow::{Context, Result};
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tnexus_protocol::{ChatMessage, LlmConfig, ToolCall};

#[derive(Debug, Serialize)]
pub struct OpenAiChatRequest<'a> {
    pub model: &'a str,
    pub messages: Vec<Value>,
    pub stream: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tools: Option<&'a [Value]>,
}

#[derive(Debug, Deserialize)]
pub struct OpenAiFullResponse {
    pub choices: Vec<OpenAiFullChoice>,
}

#[derive(Debug, Deserialize)]
pub struct OpenAiFullChoice {
    pub message: OpenAiFullMessage,
}

#[derive(Debug, Deserialize)]
pub struct OpenAiFullMessage {
    #[serde(default)]
    pub content: Option<String>,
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
    messages
        .iter()
        .map(|msg| {
            let mut obj = json!({ "role": msg.role });
            if let Some(imgs) = msg.images.as_ref().filter(|list| !list.is_empty()) {
                let mut parts = Vec::with_capacity(imgs.len() + 1);
                parts.push(json!({ "type": "text", "text": msg.content }));
                for url in imgs {
                    parts.push(json!({ "type": "image_url", "image_url": { "url": url } }));
                }
                obj["content"] = Value::Array(parts);
            } else {
                obj["content"] = json!(msg.content);
            }
            if let Some(id) = &msg.tool_call_id {
                obj["tool_call_id"] = json!(id);
            }
            if let Some(calls) = &msg.tool_calls {
                obj["tool_calls"] = json!(calls);
            }
            obj
        })
        .collect()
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
            },
            ChatMessage {
                role: ChatRole::User,
                content: "check screenshot".to_string(),
                tool_call_id: None,
                tool_calls: None,
                images: Some(vec!["data:image/png;base64,AAAA".to_string()]),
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
}
