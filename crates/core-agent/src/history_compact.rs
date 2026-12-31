//! Pure, IO-free helpers for measuring and compacting oversized history messages locally.

use tnexus_protocol::{ChatMessage, ChatRole};

pub const SUMMARY_MESSAGE_MAX_CHARS: usize = 2_500;
pub const SUMMARY_TOTAL_MAX_CHARS: usize = 48_000;
const SUMMARY_HEAD_BUDGET: usize = SUMMARY_TOTAL_MAX_CHARS / 4;

pub fn truncate_chars(text: &str, limit: usize) -> String {
    if text.chars().count() <= limit {
        return text.to_string();
    }
    text.chars().take(limit).collect()
}

/// Counts total Unicode scalar characters across content, tool calls, reasoning, and images.
pub fn history_chars(history: &[ChatMessage]) -> usize {
    history
        .iter()
        .map(|m| {
            let calls_len: usize = m
                .tool_calls
                .iter()
                .flatten()
                .map(|tc| tc.function.name.chars().count() + tc.function.arguments.chars().count())
                .sum();
            let reasoning_len = m
                .reasoning_content
                .as_deref()
                .map_or(0, |s| s.chars().count());
            let images_len: usize = m.images.iter().flatten().map(|s| s.chars().count()).sum();
            m.content.chars().count() + calls_len + reasoning_len + images_len
        })
        .sum()
}

/// Index of the first message in the "recent" window: keeps the last `keep_turns`
/// assistant tool turns and never splits tool_calls from their tool results.
pub fn recent_cutoff(history: &[ChatMessage], keep_turns: usize) -> usize {
    if history.len() <= 2 {
        return 1;
    }
    let mut cutoff = history.len();
    let mut turns = 0usize;
    for idx in (1..history.len()).rev() {
        let msg = &history[idx];
        if matches!(&msg.role, ChatRole::Assistant) && msg.tool_calls.is_some() {
            turns += 1;
            cutoff = idx;
            if turns >= keep_turns {
                break;
            }
        }
    }
    if cutoff >= history.len() {
        cutoff = history
            .iter()
            .rposition(|m| matches!(&m.role, ChatRole::User))
            .unwrap_or(1)
            .max(1);
    }
    while cutoff > 1 && matches!(&history[cutoff].role, ChatRole::Tool) {
        cutoff -= 1;
    }
    cutoff
}

/// Formats older messages for LLM summarization. When the formatted transcript
/// exceeds `SUMMARY_TOTAL_MAX_CHARS`, preserves the head (early context / prior
/// summary) and the tail (most recent older turns) instead of dropping the tail.
pub fn format_older_for_summary(messages: &[ChatMessage]) -> String {
    let entries: Vec<String> = messages.iter().map(format_single_summary_entry).collect();
    let total_chars: usize = entries.iter().map(|e| e.chars().count()).sum();
    if total_chars <= SUMMARY_TOTAL_MAX_CHARS {
        return entries.concat();
    }

    let mut head = String::new();
    let mut head_chars = 0usize;
    let mut head_end = 0usize;
    for (idx, entry) in entries.iter().enumerate() {
        let len = entry.chars().count();
        if head_chars + len > SUMMARY_HEAD_BUDGET {
            break;
        }
        head.push_str(entry);
        head_chars += len;
        head_end = idx + 1;
    }

    let marker = "\n... [middle turns omitted to fit summary budget] ...\n";
    let tail_budget = SUMMARY_TOTAL_MAX_CHARS
        .saturating_sub(head_chars)
        .saturating_sub(marker.chars().count());
    let mut tail_parts: Vec<&str> = Vec::new();
    let mut tail_chars = 0usize;
    for entry in entries[head_end..].iter().rev() {
        let len = entry.chars().count();
        if tail_chars + len > tail_budget {
            break;
        }
        tail_parts.push(entry.as_str());
        tail_chars += len;
    }
    tail_parts.reverse();

    if tail_parts.is_empty() {
        return truncate_chars(&entries.concat(), SUMMARY_TOTAL_MAX_CHARS);
    }
    format!("{head}{marker}{}", tail_parts.concat())
}

fn format_single_summary_entry(msg: &ChatMessage) -> String {
    let mut body = msg.content.clone();
    if let Some(calls) = &msg.tool_calls {
        let names = calls
            .iter()
            .map(|c| {
                format!(
                    "{}({})",
                    c.function.name,
                    truncate_chars(&c.function.arguments, 200)
                )
            })
            .collect::<Vec<_>>()
            .join("; ");
        if !names.is_empty() {
            body.push_str(&format!("\n[tool calls: {names}]"));
        }
    }
    let body = truncate_chars(&body, SUMMARY_MESSAGE_MAX_CHARS);
    let role = match &msg.role {
        ChatRole::System => "system",
        ChatRole::User => "user",
        ChatRole::Assistant => "assistant",
        ChatRole::Tool => "tool",
    };
    format!("[{role}] {body}\n---\n")
}

/// Compacts a message to `limit` chars by keeping the head (2/3) and tail (1/3)
/// with an explicit omission marker in between. Image tool payloads (`IMAGE:...\ndata:image/...`)
/// are replaced with a plain-text placeholder so downstream APIs never receive corrupted base64.
pub fn compact_message(msg: &ChatMessage, limit: usize) -> ChatMessage {
    if let Some((header, rest)) = msg.content.split_once('\n') {
        if header.starts_with("IMAGE:") && rest.trim_start().starts_with("data:image/") {
            return ChatMessage {
                role: msg.role.clone(),
                content: format!(
                    "[Image tool output compacted: {header}; re-read the image if still needed]"
                ),
                tool_call_id: msg.tool_call_id.clone(),
                tool_calls: msg.tool_calls.clone(),
                images: None,
                reasoning_content: msg.reasoning_content.clone(),
            };
        }
    }
    let chars: Vec<char> = msg.content.chars().collect();
    if chars.len() <= limit {
        return msg.clone();
    }
    let head_len = limit * 2 / 3;
    let tail_len = limit.saturating_sub(head_len);
    let head: String = chars[..head_len].iter().collect();
    let tail: String = chars[chars.len() - tail_len..].iter().collect();
    let omitted = chars.len() - head_len - tail_len;
    ChatMessage {
        role: msg.role.clone(),
        content: format!(
            "{head}\n... [{omitted} chars compacted by local context manager; use a targeted read/grep if needed] ...\n{tail}"
        ),
        tool_call_id: msg.tool_call_id.clone(),
        tool_calls: msg.tool_calls.clone(),
        images: msg.images.clone(),
        reasoning_content: msg.reasoning_content.clone(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tnexus_protocol::ChatRole;

    #[test]
    fn truncate_chars_limits_length() {
        assert_eq!(truncate_chars("abcdef", 3), "abc");
        assert_eq!(truncate_chars("ab", 3), "ab");
    }

    #[test]
    fn compact_message_keeps_head_and_tail_with_marker() {
        let msg = ChatMessage {
            role: ChatRole::Tool,
            content: "x".repeat(100),
            tool_call_id: Some("c1".into()),
            tool_calls: None,
            images: None,
            reasoning_content: None,
        };
        let out = compact_message(&msg, 30);
        assert!(out
            .content
            .contains("chars compacted by local context manager"));
        assert!(out.content.starts_with('x'));
        assert!(out.content.ends_with('x'));
        assert_eq!(out.tool_call_id.as_deref(), Some("c1"));
    }

    #[test]
    fn compact_message_noop_under_limit() {
        let msg = ChatMessage {
            role: ChatRole::User,
            content: "short".into(),
            tool_call_id: None,
            tool_calls: None,
            images: None,
            reasoning_content: None,
        };
        assert_eq!(compact_message(&msg, 30).content, "short");
    }

    #[test]
    fn compact_message_replaces_image_tool_payload_without_corrupting_base64() {
        let msg = ChatMessage {
            role: ChatRole::Tool,
            content: format!(
                "IMAGE:arch.png\ndata:image/png;base64,{}",
                "A".repeat(10_000)
            ),
            tool_call_id: Some("c2".into()),
            tool_calls: None,
            images: None,
            reasoning_content: None,
        };
        let out = compact_message(&msg, 200);
        assert!(out.content.contains("Image tool output compacted"));
        assert!(!out.content.starts_with("IMAGE:"));
        assert!(!out.content.contains("data:image/"));
    }
}
