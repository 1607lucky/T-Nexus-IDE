use serde_json::{json, Value};

use tnexus_protocol::{ChatMessage, ChatRole, ToolCall};

const READ_ONLY_TOOLS: &[&str] = &[
    "search_codebase",
    "read_file",
    "list_dir",
    "grep_search",
    "web_search",
    "web_fetch",
    "glob_file_search",
    "fetch_rules",
    "read_skill",
    "ask_question",
    "todo_read",
    "read_lints",
    "mcp_list_resources",
    "mcp_read_resource",
    "mcp_list_prompts",
    "browser_navigate",
    "browser_snapshot",
];

const WRITE_TOOLS: &[&str] = &[
    "edit_file",
    "multi_edit",
    "write_file",
    "delete_file",
    "rename_file",
    "generate_image",
    "browser_click",
    "browser_type",
];

pub fn is_read_only_tool(name: &str) -> bool {
    READ_ONLY_TOOLS.contains(&name)
}

pub(crate) fn is_write_tool(name: &str) -> bool {
    WRITE_TOOLS.contains(&name)
}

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

pub(crate) use crate::detached::{gate_job_control, handle_shell_detached};

pub(crate) fn is_network_tool(name: &str) -> bool {
    matches!(
        name,
        "web_search"
            | "web_fetch"
            | "browser_navigate"
            | "browser_snapshot"
            | "browser_click"
            | "browser_type"
            | "mcp_list_resources"
            | "mcp_read_resource"
            | "mcp_list_prompts"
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

/// Maximum characters of a tool output forwarded to the client stream.
/// Oversized output is truncated (head + tail) so a single huge command result
/// cannot flood the event stream and crowd out later `tool_result` frames.
const MAX_STREAMED_OUTPUT_CHARS: usize = 24_000;

pub fn truncate_streamed_output(output: &str) -> String {
    let count = output.chars().count();
    if count <= MAX_STREAMED_OUTPUT_CHARS {
        return output.to_string();
    }
    let head_len = MAX_STREAMED_OUTPUT_CHARS * 2 / 3;
    let tail_len = MAX_STREAMED_OUTPUT_CHARS - head_len;
    let head: String = output.chars().take(head_len).collect();
    let tail: String = output.chars().skip(count - tail_len).collect();
    format!(
        "{head}\n... [{} chars truncated for streaming; full output kept in history] ...\n{tail}",
        count - MAX_STREAMED_OUTPUT_CHARS
    )
}

pub(crate) fn emit_utf8_chunks(text: &str, max_bytes: usize, mut on_chunk: impl FnMut(&str)) {
    let mut start = 0;
    while start < text.len() {
        let mut end = (start + max_bytes).min(text.len());
        while end > start && !text.is_char_boundary(end) {
            end -= 1;
        }
        if end == start {
            end = text[start..]
                .chars()
                .next()
                .map_or(text.len(), |c| start + c.len_utf8());
        }
        on_chunk(&text[start..end]);
        start = end;
    }
}
