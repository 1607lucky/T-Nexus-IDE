use serde_json::{json, Value};
use tnexus_protocol::ChatMessage;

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
