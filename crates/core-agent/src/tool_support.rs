use serde_json::{json, Value};

use tnexus_protocol::{ChatMessage, ChatRole, ToolCall};

pub(crate) fn parse_tool_args(raw: &str) -> anyhow::Result<Value> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(json!({}));
    }
    if let Ok(v) = serde_json::from_str::<Value>(trimmed) {
        return Ok(v);
    }
    if let Ok(v) = json5::from_str::<Value>(trimmed) {
        return Ok(v);
    }
    let unfenced = trimmed
        .trim_start_matches("```json")
        .trim_start_matches("```")
        .trim_end_matches("```")
        .trim();
    if let Ok(v) = json5::from_str::<Value>(unfenced) {
        return Ok(v);
    }
    anyhow::bail!("Invalid JSON arguments for tool call. Please fix the JSON syntax and retry.")
}

pub(crate) fn count_recent_failures(history: &[ChatMessage], tool_name: &str) -> usize {
    history
        .iter()
        .rev()
        .take(8)
        .filter(|m| matches!(&m.role, ChatRole::Tool) && m.content.starts_with("Tool error:"))
        .filter(|m| {
            let Some(id) = m.tool_call_id.as_deref() else {
                return false;
            };
            history.iter().rev().take(12).any(|a| {
                a.tool_calls.as_ref().is_some_and(|calls| {
                    calls
                        .iter()
                        .any(|c| c.id == id && c.function.name == tool_name)
                })
            })
        })
        .count()
}

pub(crate) fn is_network_tool(name: &str) -> bool {
    matches!(
        name,
        "web_search"
            | "web_fetch"
            | "browser_navigate"
            | "browser_snapshot"
            | "browser_click"
            | "browser_type"
    )
}

pub(crate) fn skip_remaining_tools(
    remaining: impl Iterator<Item = ToolCall>,
    history: &mut Vec<ChatMessage>,
) {
    for skipped in remaining {
        history.push(ChatMessage {
            role: ChatRole::Tool,
            content: "[Skipped] Not executed because the user rejected a previous approval."
                .to_string(),
            tool_call_id: Some(skipped.id),
            tool_calls: None,
            images: None,
            reasoning_content: None,
        });
    }
}
