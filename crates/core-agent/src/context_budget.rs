use tnexus_protocol::{ChatMessage, ChatRole};

const MAX_HISTORY_CHARS: usize = 96_000;
const KEEP_RECENT_MESSAGES: usize = 6;
const OLD_TOOL_MAX_CHARS: usize = 600;
const OLD_TEXT_MAX_CHARS: usize = 1200;

/// Compacts older tool outputs and verbose messages when history exceeds the local char budget,
/// preserving the system prompt and the most recent messages verbatim.
pub fn prune_history_for_budget(history: &[ChatMessage]) -> Vec<ChatMessage> {
    let total: usize = history.iter().map(|m| m.content.len()).sum();
    if total <= MAX_HISTORY_CHARS || history.len() <= KEEP_RECENT_MESSAGES + 1 {
        return history.to_vec();
    }

    let cutoff = history.len().saturating_sub(KEEP_RECENT_MESSAGES);
    let mut out: Vec<ChatMessage> = history
        .iter()
        .enumerate()
        .map(|(idx, msg)| {
            if idx == 0 || idx >= cutoff {
                return msg.clone();
            }
            if matches!(msg.role, ChatRole::Tool) && msg.content.len() > OLD_TOOL_MAX_CHARS {
                return compact_message(msg, OLD_TOOL_MAX_CHARS);
            }
            msg.clone()
        })
        .collect();

    let after_tools: usize = out.iter().map(|m| m.content.len()).sum();
    if after_tools > MAX_HISTORY_CHARS {
        for msg in out.iter_mut().take(cutoff).skip(1) {
            if msg.content.len() > OLD_TEXT_MAX_CHARS {
                *msg = compact_message(msg, OLD_TEXT_MAX_CHARS);
            }
        }
    }
    out
}

fn compact_message(msg: &ChatMessage, limit: usize) -> ChatMessage {
    let head: String = msg.content.chars().take(limit).collect();
    let omitted = msg.content.len().saturating_sub(head.len());
    ChatMessage {
        role: msg.role.clone(),
        content: format!("{head}\n... [{omitted} chars compacted by local context manager]"),
        tool_call_id: msg.tool_call_id.clone(),
        tool_calls: msg.tool_calls.clone(),
        images: msg.images.clone(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn msg(role: ChatRole, content: String) -> ChatMessage {
        ChatMessage {
            role,
            content,
            tool_call_id: None,
            tool_calls: None,
            images: None,
        }
    }

    #[test]
    fn compacts_old_tool_outputs_but_preserves_recent_messages() {
        let mut history = vec![msg(ChatRole::System, "sys".to_string())];
        history.push(msg(ChatRole::Tool, "x".repeat(100_000)));
        for i in 0..6 {
            history.push(msg(ChatRole::User, format!("recent-{i}")));
        }

        let pruned = prune_history_for_budget(&history);
        assert_eq!(pruned.len(), history.len());
        assert!(pruned[1]
            .content
            .contains("compacted by local context manager"));
        assert_eq!(pruned[7].content, "recent-5");
    }
}
