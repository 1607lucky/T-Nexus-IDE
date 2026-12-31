use std::time::Duration;

use tnexus_llm::LlmClient;
use tnexus_protocol::{ChatMessage, ChatRole, LlmConfig};
use tokio_util::sync::CancellationToken;

use crate::history_budget::HistoryBudget;
use crate::history_compact::{
    compact_message, format_older_for_summary, history_chars, recent_cutoff, truncate_chars,
};

const KEEP_RECENT_TURNS: usize = 6;
const FALLBACK_RECENT_TURNS: &[usize] = &[KEEP_RECENT_TURNS, 4, 2, 1];
const MIN_COMPACT_CHARS: usize = 2_000;
const SUMMARY_MAX_TOKENS: u32 = 2_500;
const PRESERVED_USER_GOAL_MAX_CHARS: usize = 4_000;
const OLD_TOOL_MAX_CHARS: usize = 6_000;
const OLD_TEXT_MAX_CHARS: usize = 5_000;
const HARD_OLD_MAX_CHARS: usize = 1_600;
const RECENT_TOOL_MAX_CHARS: usize = 24_000;
const EMERGENCY_TOOL_LIMITS: &[usize] = &[8_000, 3_000, 1_200];
const SUMMARY_TAG_PREFIX: &str = "<conversation_summary>";
/// Hard bound on the summarization LLM call so a hung/slow endpoint cannot
/// silently block the whole turn before any event is emitted.
const SUMMARY_TIMEOUT: Duration = Duration::from_secs(45);

/// Auto-compacts history if needed, then prunes remaining oversized old
/// messages to fit budget, tightening the budget with the real prompt size
/// reported by the previous LLM response in the same run (if any).
pub async fn prepare_budgeted_history_with_usage<F>(
    llm: &LlmClient,
    config: &LlmConfig,
    history: &mut Vec<ChatMessage>,
    last_prompt_tokens: Option<u64>,
    cancel: &CancellationToken,
    mut on_phase: F,
) -> Vec<ChatMessage>
where
    F: FnMut(&str),
{
    let budget = HistoryBudget::from_window(config.context_window_tokens)
        .with_last_prompt_usage(last_prompt_tokens);
    let will_compact = history_chars(history) > budget.auto_compact_chars && history.len() > 2;
    if will_compact {
        // Tell the UI (and the watchdog) that we are doing silent summary work.
        on_phase("compacting");
    }
    auto_compact_history(llm, config, history, cancel, budget).await;
    if will_compact {
        on_phase("");
    }
    prune_history_for_budget(history, budget)
}

/// Automatically summarizes older turns using the configured LLM when history grows past
/// the auto-compact budget, preserving the system prompt, the original user goal, and the
/// most recent complete turns (dynamically shrinking the recent window if needed).
pub async fn auto_compact_history(
    llm: &LlmClient,
    config: &LlmConfig,
    history: &mut Vec<ChatMessage>,
    cancel: &CancellationToken,
    budget: HistoryBudget,
) {
    let total = history_chars(history);
    if total <= budget.auto_compact_chars || history.len() <= 2 {
        return;
    }
    let Some((preserve_user, start_idx, cutoff)) = select_compact_range(history) else {
        return;
    };
    let older = format_older_for_summary(&history[start_idx..cutoff]);
    if older.chars().count() < MIN_COMPACT_CHARS {
        return;
    }
    let prompt = vec![
        ChatMessage {
            role: ChatRole::System,
            content: "Summarize the earlier coding session concisely as bullet points. Preserve: the original user goal and constraints, key findings, file paths and line numbers, decisions made, edits already applied, errors observed, and remaining open tasks. Do not invent facts.".to_string(),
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
    summary_config.reasoning_effort = None;
    summary_config.max_mode = None;
    summary_config.max_tokens = Some(
        summary_config
            .max_tokens
            .map(|n| n.min(SUMMARY_MAX_TOKENS))
            .unwrap_or(SUMMARY_MAX_TOKENS),
    );
    let Ok(Ok(summary)) = tokio::time::timeout(
        SUMMARY_TIMEOUT,
        llm.chat_with_tools_cancellable(&summary_config, &prompt, &[], cancel.clone()),
    )
    .await
    else {
        // Timed out or failed: fall back to local truncation (handled by caller).
        return;
    };
    if summary.content.trim().is_empty() {
        return;
    }
    let mut next = Vec::with_capacity(history.len() - cutoff + 3);
    next.push(history[0].clone());
    if preserve_user {
        let mut goal = history[1].clone();
        if goal.content.chars().count() > PRESERVED_USER_GOAL_MAX_CHARS {
            goal.content = truncate_chars(&goal.content, PRESERVED_USER_GOAL_MAX_CHARS);
        }
        goal.images = None;
        next.push(goal);
    }
    next.push(ChatMessage {
        role: ChatRole::User,
        content: format!(
            "{SUMMARY_TAG_PREFIX}\n{}\n</conversation_summary>",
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

/// Picks `(preserve_initial_user_goal, summary_start_idx, cutoff)`, stepping down the
/// recent-turn window if needed so heavy parallel tool bursts can still be summarized.
fn select_compact_range(history: &[ChatMessage]) -> Option<(bool, usize, usize)> {
    let preserve_user = history.get(1).is_some_and(|m| {
        matches!(&m.role, ChatRole::User) && !m.content.trim_start().starts_with(SUMMARY_TAG_PREFIX)
    });
    let start_idx = if preserve_user { 2 } else { 1 };
    for &keep_turns in FALLBACK_RECENT_TURNS {
        let cutoff = recent_cutoff(history, keep_turns);
        if cutoff > start_idx {
            return Some((preserve_user, start_idx, cutoff));
        }
    }
    None
}

/// Compacts older tool outputs and verbose messages when history exceeds the local char budget,
/// preserving the system prompt and recent complete tool turns, and falling back to progressive
/// recent-turn tool compaction when parallel tool bursts alone exceed the budget.
pub fn prune_history_for_budget(
    history: &[ChatMessage],
    budget: HistoryBudget,
) -> Vec<ChatMessage> {
    if history_chars(history) <= budget.max_chars || history.len() <= 2 {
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
        // Old images and old reasoning chains are pure weight once their turn is done.
        if msg.images.is_some() {
            msg.images = None;
        }
        if msg.reasoning_content.is_some() {
            msg.reasoning_content = None;
        }
    }
    if history_chars(&out) > budget.max_chars {
        for msg in out.iter_mut().take(cutoff).skip(1) {
            if !matches!(&msg.role, ChatRole::System)
                && msg.content.chars().count() > HARD_OLD_MAX_CHARS
            {
                *msg = compact_message(msg, HARD_OLD_MAX_CHARS);
            }
        }
    }
    if history_chars(&out) > budget.max_chars {
        for msg in out.iter_mut().skip(cutoff) {
            if matches!(&msg.role, ChatRole::Tool)
                && msg.content.chars().count() > RECENT_TOOL_MAX_CHARS
            {
                *msg = compact_message(msg, RECENT_TOOL_MAX_CHARS);
            }
        }
    }
    // Emergency pass: if recent parallel tool calls still blow past the budget,
    // progressively shrink recent tool outputs and drop stale reasoning/images.
    for &limit in EMERGENCY_TOOL_LIMITS {
        if history_chars(&out) <= budget.max_chars {
            break;
        }
        let last_idx = out.len().saturating_sub(1);
        for (idx, msg) in out.iter_mut().enumerate().skip(cutoff) {
            if matches!(&msg.role, ChatRole::Tool) && msg.content.chars().count() > limit {
                *msg = compact_message(msg, limit);
            }
            if idx < last_idx {
                msg.reasoning_content = None;
                msg.images = None;
            }
        }
    }
    out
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
        for i in 0..(KEEP_RECENT_TURNS + 2) {
            history.extend(tool_turn(&format!("c{i}"), format!("out{i}")));
        }
        let cutoff = recent_cutoff(&history, KEEP_RECENT_TURNS);
        assert!(matches!(&history[cutoff].role, ChatRole::Assistant));
        assert!(history[cutoff].tool_calls.is_some());
        assert_eq!(history.len() - cutoff, KEEP_RECENT_TURNS * 2);
        assert!(matches!(&history[cutoff - 1].role, ChatRole::Tool));
    }

    #[test]
    fn images_count_toward_history_budget_and_old_images_are_dropped() {
        let image = "data:image/png;base64,".to_string() + &"i".repeat(50_000);
        let mut old = msg(ChatRole::User, "old request".to_string());
        old.images = Some(vec![image.clone()]);
        let history = vec![
            msg(ChatRole::System, "sys".to_string()),
            old,
            tool_call_assistant("c1"),
            tool_msg("c1", "out".to_string()),
        ];
        assert!(history_chars(&history) > 50_000, "images must be counted");

        let pruned = prune_history_for_budget(&history, HistoryBudget::from_window(Some(8_000)));
        assert!(
            pruned[1].images.is_none(),
            "old images must be dropped by the pruner"
        );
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
        let pruned = prune_history_for_budget(&history, HistoryBudget::from_window(Some(32_000)));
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
        for i in 2..=KEEP_RECENT_TURNS {
            history.extend(tool_turn(&format!("small-{i}"), format!("small-{i}")));
        }

        let pruned = prune_history_for_budget(&history, HistoryBudget::from_window(Some(32_000)));
        assert!(pruned[3]
            .content
            .contains("chars compacted by local context manager"));
        assert!(pruned[3].content.starts_with('o'));
        assert!(pruned[3].content.ends_with('o'));
        assert_eq!(pruned[5].content, recent_big);
    }

    #[test]
    fn emergency_prune_shrinks_recent_tool_burst_to_fit_budget() {
        let mut history = vec![
            msg(ChatRole::System, "sys".to_string()),
            msg(ChatRole::User, "analyze entire repo".to_string()),
        ];
        // 5 recent turns with 30k chars each = 150k chars, well over a 16k-token (48k char) budget
        for i in 0..5 {
            history.extend(tool_turn(&format!("r{i}"), "a".repeat(30_000)));
        }
        let budget = HistoryBudget::from_window(Some(16_000));
        let pruned = prune_history_for_budget(&history, budget);
        assert!(
            history_chars(&pruned) <= budget.max_chars,
            "expected <= {}, got {}",
            budget.max_chars,
            history_chars(&pruned)
        );
    }

    #[test]
    fn select_compact_range_preserves_user_goal_and_steps_down_recent_turns() {
        let mut history = vec![
            msg(ChatRole::System, "sys".to_string()),
            msg(ChatRole::User, "original goal".to_string()),
        ];
        for i in 0..3 {
            history.extend(tool_turn(&format!("c{i}"), "x".repeat(5_000)));
        }
        let (preserve, start, cutoff) =
            select_compact_range(&history).expect("should step down keep_turns to 2 or 1");
        assert!(preserve);
        assert_eq!(start, 2);
        assert!(cutoff > start);
    }

    #[test]
    fn format_older_for_summary_keeps_head_and_tail_when_oversized() {
        let mut msgs = Vec::new();
        for i in 0..40 {
            msgs.push(msg(
                ChatRole::Tool,
                format!("TURN_{i:02}_START {} TURN_{i:02}_END", "x".repeat(2_000)),
            ));
        }
        let formatted = format_older_for_summary(&msgs);
        assert!(formatted.contains("TURN_00_START"));
        assert!(formatted.contains("TURN_39_START"));
        assert!(formatted.contains("middle turns omitted"));
    }
}
