//! Pure, IO-free helpers for compacting oversized history messages locally.

use tnexus_protocol::ChatMessage;

pub fn truncate_chars(text: &str, limit: usize) -> String {
    if text.chars().count() <= limit {
        return text.to_string();
    }
    text.chars().take(limit).collect()
}

/// Compacts a message to `limit` chars by keeping the head (2/3) and tail (1/3)
/// with an explicit omission marker in between.
pub fn compact_message(msg: &ChatMessage, limit: usize) -> ChatMessage {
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
}
