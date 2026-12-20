use tnexus_llm::LlmClient;
use tnexus_protocol::{ChatMessage, ChatRole, LlmConfig};
use tokio_util::sync::CancellationToken;

const MAX_HISTORY_CHARS: usize = 96_000;
const AUTO_COMPACT_CHARS: usize = 80_000;
const KEEP_RECENT_TURNS: usize = 3;
const MIN_COMPACT_CHARS: usize = 2_000;
const SUMMARY_MESSAGE_MAX_CHARS: usize = 4_000;
const SUMMARY_TOTAL_MAX_CHARS: usize = 60_000;
const SUMMARY_MAX_TOKENS: u32 = 1_500;
const OLD_TOOL_MAX_CHARS: usize = 4_000;
const OLD_TEXT_MAX_CHARS: usize = 4_000;
const HARD_OLD_MAX_CHARS: usize = 800;
const RECENT_TOOL_MAX_CHARS: usize = 16_000;

/// Auto-compacts history if needed, then prunes remaining oversized old messages to fit budget.
pub async fn prepare_budgeted_history(
    llm: &LlmClient,
    config: &LlmConfig,
    history: &mut Vec<ChatMessage>,
    cancel: &CancellationToken,
) -> Vec<ChatMessage> {
    auto_compact_history(llm, config, history, cancel).await;
    prune_history_for_budget(history)
}

/// Automatically summarizes older turns using the configured LLM when history grows past
/// `AUTO_COMPACT_CHARS`, preserving the system prompt and the most recent complete turns.
pub async fn auto_compact_history(
    llm: &LlmClient,
    config: &LlmConfig,
    history: &mut Vec<ChatMessage>,
    cancel: &CancellationToken,
) {
    let total = history_chars(history);
    if total <= AUTO_COMPACT_CHARS || history.len() <= 2 {
        return;
    }
    let cutoff = recent_cutoff(history, KEEP_RECENT_TURNS);
    if cutoff <= 1 {
        return;
    }
    let older = format_older_for_summary(&history[1..cutoff]);
    if older.chars().count() < MIN_COMPACT_CHARS {
        return;
    }
    let prompt = vec![
        ChatMessage {
            role: ChatRole::System,
            content: "Summarize the earlier coding session concisely as bullet points. Preserve: user intent, key findings, file paths and line numbers, decisions made, edits already applied, errors observed, and open tasks. Do not invent facts.".to_string(),
            tool_call_id: None,
            tool_calls: None,
            images: None,
            reasoning_content: None,
        },
        ChatMessage {
            role: ChatRole::User,
            content: older,
            tool_call_id: None,
            tool_calls: None,
            images: None,
            reasoning_content: None,
        },
    ];
    let mut summary_config = config.clone();
    summary_config.max_tokens = Some(
        summary_config
            .max_tokens
            .map(|n| n.min(SUMMARY_MAX_TOKENS))
            .unwrap_or(SUMMARY_MAX_TOKENS),
    );
    let Ok(summary) = llm
        .chat_with_tools_cancellable(&summary_config, &prompt, &[], cancel.clone())
        .await
    else {
        return;
    };
    if summary.content.trim().is_empty() {
        return;
    }
    let mut next = Vec::with_capacity(history.len() - cutoff + 2);
    next.push(history[0].clone());
    next.push(ChatMessage {
        role: ChatRole::User,
        content: format!(
            "<conversation_summary>\n{}\n</conversation_summary>",
            summary.content.trim()
        ),
        tool_call_id: None,
        tool_calls: None,
        images: None,
        reasoning_content: None,
    });
    next.extend_from_slice(&history[cutoff..]);
    *history = next;
}

/// Compacts older tool outputs and verbose messages when history exceeds the local char budget,
/// preserving the system prompt, the latest user request, and recent complete tool turns verbatim.
pub fn prune_history_for_budget(history: &[ChatMessage]) -> Vec<ChatMessage> {
    if history_chars(history) <= MAX_HISTORY_CHARS || history.len() <= 2 {
        return history.to_vec();
    }
    let cutoff = recent_cutoff(history, KEEP_RECENT_TURNS);
    let mut out = history.to_vec();
    for msg in out.iter_mut().take(cutoff).skip(1) {
        let limit = match &msg.role {
            ChatRole::Tool => OLD_TOOL_MAX_CHARS,
            ChatRole::System => continue,
            ChatRole::User | ChatRole::Assistant => OLD_TEXT_MAX_CHARS,
        };
        if msg.content.chars().count() > limit {
            *msg = compact_message(msg, limit);
        }
    }
    if history_chars(&out) > MAX_HISTORY_CHARS {
        for msg in out.iter_mut().take(cutoff).skip(1) {
            if !matches!(&msg.role, ChatRole::System)
                && msg.content.chars().count() > HARD_OLD_MAX_CHARS
            {
                *msg = compact_message(msg, HARD_OLD_MAX_CHARS);
            }
        }
    }
    if history_chars(&out) > MAX_HISTORY_CHARS {
        for msg in out.iter_mut().skip(cutoff) {
            if matches!(&msg.role, ChatRole::Tool)
                && msg.content.chars().count() > RECENT_TOOL_MAX_CHARS
            {
                *msg = compact_message(msg, RECENT_TOOL_MAX_CHARS);
            }
        }
    }
    out
}

fn history_chars(history: &[ChatMessage]) -> usize {
    history.iter().map(|m| m.content.len()).sum()
}

/// Index of the first message in the "recent" window: keeps the latest user request,
/// the last `keep_turns` assistant tool turns, and never splits tool_calls from tool results.
fn recent_cutoff(history: &[ChatMessage], keep_turns: usize) -> usize {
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

fn format_older_for_summary(messages: &[ChatMessage]) -> String {
    let mut out = String::new();
    for msg in messages {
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
        out.push_str(&format!("[{role}] {body}\n---\n"));
        if out.len() >= SUMMARY_TOTAL_MAX_CHARS {
            break;
        }
    }
    truncate_chars(&out, SUMMARY_TOTAL_MAX_CHARS)
}

fn truncate_chars(text: &str, limit: usize) -> String {
    if text.chars().count() <= limit {
        return text.to_string();
    }
    text.chars().take(limit).collect()
}

fn compact_message(msg: &ChatMessage, limit: usize) -> ChatMessage {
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
    use tnexus_protocol::{ToolCall, ToolCallFunction};

    fn msg(role: ChatRole, content: String) -> ChatMessage {
        ChatMessage {
            role,
            content,
            tool_call_id: None,
            tool_calls: None,
            images: None,
            reasoning_content: None,
        }
    }

    fn tool_call_assistant(id: &str) -> ChatMessage {
        ChatMessage {
            role: ChatRole::Assistant,
            content: String::new(),
            tool_call_id: None,
            tool_calls: Some(vec![ToolCall {
                id: id.to_string(),
                call_type: "function".to_string(),
                function: ToolCallFunction {
                    name: "read_file".to_string(),
                    arguments: "{}".to_string(),
                },
            }]),
            images: None,
            reasoning_content: None,
        }
    }

    fn tool_msg(id: &str, content: String) -> ChatMessage {
        ChatMessage {
            role: ChatRole::Tool,
            content,
            tool_call_id: Some(id.to_string()),
            tool_calls: None,
            images: None,
            reasoning_content: None,
        }
    }

    fn tool_turn(id: &str, content: String) -> Vec<ChatMessage> {
        vec![tool_call_assistant(id), tool_msg(id, content)]
    }

    #[test]
    fn recent_cutoff_keeps_latest_user_and_complete_tool_turns() {
        let mut history = vec![
            msg(ChatRole::System, "sys".to_string()),
            msg(ChatRole::User, "task".to_string()),
        ];
        for i in 0..5 {
            history.extend(tool_turn(&format!("c{i}"), format!("out{i}")));
        }
        let cutoff = recent_cutoff(&history, KEEP_RECENT_TURNS);
        assert!(matches!(&history[cutoff].role, ChatRole::Assistant));
        assert!(history[cutoff].tool_calls.is_some());
        assert_eq!(history.len() - cutoff, KEEP_RECENT_TURNS * 2);
        assert!(matches!(&history[cutoff - 1].role, ChatRole::Tool));
    }

    #[test]
    fn prune_leaves_history_untouched_under_budget() {
        let big = "x".repeat(5_000);
        let history = vec![
            msg(ChatRole::System, "sys".to_string()),
            msg(ChatRole::User, "task".to_string()),
            tool_call_assistant("c1"),
            tool_msg("c1", big.clone()),
        ];
        let pruned = prune_history_for_budget(&history);
        assert_eq!(pruned[3].content, big);
    }

    #[test]
    fn prune_compacts_old_tool_outputs_but_keeps_recent_turn_verbatim() {
        let old_big = "o".repeat(60_000);
        let recent_big = "r".repeat(40_000);
        let mut history = vec![
            msg(ChatRole::System, "sys".to_string()),
            msg(ChatRole::User, "task".to_string()),
        ];
        history.extend(tool_turn("old", old_big));
        history.extend(tool_turn("recent", recent_big.clone()));
        history.extend(tool_turn("small-2", "two".to_string()));
        history.extend(tool_turn("small-3", "three".to_string()));

        let pruned = prune_history_for_budget(&history);
        assert!(pruned[3]
            .content
            .contains("chars compacted by local context manager"));
        assert!(pruned[3].content.starts_with('o'));
        assert!(pruned[3].content.ends_with('o'));
        assert_eq!(pruned[5].content, recent_big);
    }
}
