use std::path::PathBuf;
use std::time::Duration;

use anyhow::{bail, Result};
use serde_json::Value;
use tokio_util::sync::CancellationToken;

use tnexus_llm::LlmClient;
use tnexus_protocol::{
    is_context_overflow_error, parse_context_limit_from_error, resolve_context_window,
    AgentEventKind, ChatMessage, ChatRole, LlmConfig,
};

use crate::context_budget::prepare_budgeted_history_with_usage;
use crate::loop_guard::ToolLoopGuard;
use crate::tools::subagent_tools::{
    apply_subagent_tools, build_subagent_tools, push_continuation, subagent_history, worker_label,
    SubagentToolCtx,
};

const MAX_SUBAGENT_STEPS: usize = 20;
const MAX_SUBAGENT_OVERFLOW_RETRIES: usize = 2;
const MAX_SUBAGENT_CONTINUATIONS: usize = 2;
const SUBAGENT_HEARTBEAT_INTERVAL: Duration = Duration::from_secs(25);

pub const SUBAGENT_PROMPT: &str = "\
You are a Worker Subagent spawned by T-Nexus IDE's main Agent.
<rules>
- Stay strictly within the delegated task and keep your context focused.
- Ground truth only: never guess file paths, symbols, types, or behaviors — verify in actual source files via `glob_file_search`, `grep_search`, `search_codebase`, `list_dir`, and `read_file`.
- Batch independent read-only tool calls in parallel in a single turn.
- If `kind=edit`: inspect callers/types before editing, follow workspace rules (`AGENTS.md`/`CLAUDE.md`), make minimal surgical edits via `edit_file`/`multi_edit`, and never leave temporary debug code.
- If `kind=shell`: run targeted commands, read full error output before retrying, and never repeat an identical failing command.
- Return a concise, structured report with exact file paths, line numbers, verified findings/changes, and any remaining risks or blockers. Never ask the user questions.
</rules>";

#[derive(Clone, Copy)]
pub struct SubagentPolicy<'a> {
    pub privacy_mode: bool,
    pub manual_mode: bool,
    pub allow_shell_auto: bool,
    pub allow_commands: &'a [String],
    pub deny_commands: &'a [String],
}

impl<'a> SubagentPolicy<'a> {
    pub(crate) fn from_tool_ctx(ctx: &crate::tool_loop::ToolContext<'a>) -> Self {
        Self {
            privacy_mode: ctx.privacy_mode,
            manual_mode: ctx.manual_mode,
            allow_shell_auto: !ctx.manual_mode
                && (ctx.auto_run
                    || ctx.permission_mode == "auto"
                    || ctx.permission_mode == "always"),
            allow_commands: ctx.allow_commands,
            deny_commands: ctx.deny_commands,
        }
    }
}

pub struct SubagentRun<'a> {
    pub llm: &'a LlmClient,
    pub config: &'a LlmConfig,
    pub roots: &'a [PathBuf],
    pub session_id: &'a str,
    pub args: &'a Value,
    pub policy: SubagentPolicy<'a>,
    pub cancel: &'a CancellationToken,
}

struct SubagentState {
    label: String,
    history: Vec<ChatMessage>,
    effective_window: u64,
    last_prompt_tokens: Option<u64>,
    loop_guard: ToolLoopGuard,
    accumulated_text: String,
    continuations: usize,
}

impl SubagentState {
    fn new(run: &SubagentRun<'_>, task: &str, kind: &str) -> Self {
        Self {
            label: worker_label(run.args, task, kind),
            history: subagent_history(run.roots, task, kind),
            effective_window: resolve_context_window(
                &run.config.model,
                run.config.context_window_tokens,
                None,
            )
            .tokens,
            last_prompt_tokens: None,
            loop_guard: ToolLoopGuard::with_unbound(false),
            accumulated_text: String::new(),
            continuations: 0,
        }
    }
}

/// Runs an isolated subagent loop to keep intermediate exploration out of the main context.
pub async fn run_research_subagent<F>(run: SubagentRun<'_>, emit: &mut F) -> Result<String>
where
    F: FnMut(AgentEventKind),
{
    if crate::sandbox::is_unbound_workspace(&run.roots[0]) {
        bail!("delegate_subagent is disabled when no project workspace is bound");
    }
    let task = run
        .args
        .get("task")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();
    if task.is_empty() {
        bail!("Missing required `task` parameter for delegate_subagent");
    }
    let kind = run
        .args
        .get("kind")
        .and_then(Value::as_str)
        .unwrap_or("explore");
    let tools = build_subagent_tools(kind);
    let mut state = SubagentState::new(&run, task, kind);

    emit(AgentEventKind::SubagentStatus {
        name: state.label.clone(),
        detail: format!("started ({kind}): {task}"),
    });
    for step in 0..MAX_SUBAGENT_STEPS {
        if run.cancel.is_cancelled() {
            bail!("Cancelled");
        }
        emit(AgentEventKind::SubagentStatus {
            name: state.label.clone(),
            detail: format!("step {}/{}", step + 1, MAX_SUBAGENT_STEPS),
        });
        let resp = call_subagent_step(&run, &mut state, &tools, emit).await?;
        if let Some(final_text) = finish_if_no_tools(&run, &mut state, &resp, emit) {
            return Ok(final_text);
        }
        if resp.tool_calls.is_empty() {
            continue;
        }
        if state.loop_guard.observe_step(&resp.tool_calls).is_some() {
            emit(AgentEventKind::SubagentStatus {
                name: state.label.clone(),
                detail: "loop detected; synthesizing findings".to_string(),
            });
            break;
        }
        run_subagent_turn(&run, kind, &mut state, resp, emit).await;
    }

    synthesize_partial_findings(&run, &mut state, emit).await
}

fn finish_if_no_tools<F>(
    run: &SubagentRun<'_>,
    state: &mut SubagentState,
    resp: &tnexus_llm::LlmToolResponse,
    emit: &mut F,
) -> Option<String>
where
    F: FnMut(AgentEventKind),
{
    if !resp.tool_calls.is_empty() {
        return None;
    }
    if !resp.content.trim().is_empty() {
        state.accumulated_text.push_str(&resp.content);
    }
    if resp.finish_reason.as_deref() == Some("length")
        && state.continuations < MAX_SUBAGENT_CONTINUATIONS
        && !run.cancel.is_cancelled()
    {
        state.continuations += 1;
        push_continuation(&mut state.history, &resp.content);
        return None;
    }
    emit(AgentEventKind::SubagentStatus {
        name: state.label.clone(),
        detail: "finished".to_string(),
    });
    Some(if state.accumulated_text.trim().is_empty() {
        "Subagent finished with no findings.".to_string()
    } else {
        std::mem::take(&mut state.accumulated_text)
    })
}

async fn run_subagent_turn<F>(
    run: &SubagentRun<'_>,
    kind: &str,
    state: &mut SubagentState,
    resp: tnexus_llm::LlmToolResponse,
    emit: &mut F,
) where
    F: FnMut(AgentEventKind),
{
    state.history.push(ChatMessage {
        role: ChatRole::Assistant,
        content: resp.content,
        tool_call_id: None,
        tool_calls: Some(resp.tool_calls.clone()),
        images: None,
        reasoning_content: Some(resp.reasoning_content).filter(|text| !text.is_empty()),
    });
    apply_subagent_tools(
        &SubagentToolCtx {
            roots: run.roots,
            session_id: run.session_id,
            kind,
            policy: run.policy,
            cancel: run.cancel,
            label: &state.label,
        },
        resp.tool_calls,
        &mut state.history,
        emit,
    )
    .await;
}

async fn synthesize_partial_findings<F>(
    run: &SubagentRun<'_>,
    state: &mut SubagentState,
    emit: &mut F,
) -> Result<String>
where
    F: FnMut(AgentEventKind),
{
    if run.cancel.is_cancelled() {
        bail!("Cancelled");
    }
    emit(AgentEventKind::SubagentStatus {
        name: state.label.clone(),
        detail: "synthesizing collected findings".to_string(),
    });
    state.history.push(ChatMessage {
        role: ChatRole::User,
        content: "You have reached the exploration step limit. Do NOT call any tools. Synthesize all verified findings, exact file paths, line numbers, architecture details, and remaining gaps from your exploration so far into a concise structured report.".to_string(),
        tool_call_id: None,
        tool_calls: None,
        images: None,
        reasoning_content: None,
    });
    match call_subagent_step(run, state, &[], emit).await {
        Ok(resp) if !resp.content.trim().is_empty() => {
            emit(AgentEventKind::SubagentStatus {
                name: state.label.clone(),
                detail: "finished (synthesized at step limit)".to_string(),
            });
            Ok(resp.content)
        }
        _ => Ok("Subagent reached step limit; partial exploration complete.".to_string()),
    }
}

async fn call_subagent_step<F>(
    run: &SubagentRun<'_>,
    state: &mut SubagentState,
    tools: &[Value],
    emit: &mut F,
) -> Result<tnexus_llm::LlmToolResponse>
where
    F: FnMut(AgentEventKind),
{
    for attempt in 0..=MAX_SUBAGENT_OVERFLOW_RETRIES {
        let mut step_config = run.config.clone();
        step_config.context_window_tokens = Some(state.effective_window);
        let budgeted = prepare_budgeted_history_with_usage(
            run.llm,
            &step_config,
            &mut state.history,
            state.last_prompt_tokens,
            run.cancel,
            |phase| {
                if !phase.is_empty() {
                    emit(AgentEventKind::SubagentStatus {
                        name: state.label.clone(),
                        detail: phase.to_string(),
                    });
                }
            },
        )
        .await;
        match call_with_heartbeat(run.llm, &step_config, &budgeted, tools, run.cancel, || {
            emit(AgentEventKind::SubagentStatus {
                name: state.label.clone(),
                detail: "working…".to_string(),
            });
        })
        .await
        {
            Ok(resp) => {
                if resp.prompt_tokens > 0 {
                    state.last_prompt_tokens = Some(resp.prompt_tokens as u64);
                }
                return Ok(resp);
            }
            Err(err) if attempt < MAX_SUBAGENT_OVERFLOW_RETRIES && !run.cancel.is_cancelled() => {
                let msg = format!("{err:#}");
                if !is_context_overflow_error(&msg) {
                    return Err(err);
                }
                let next_win = parse_context_limit_from_error(&msg)
                    .filter(|&limit| limit < state.effective_window)
                    .unwrap_or_else(|| (state.effective_window / 2).max(8_000));
                if next_win >= state.effective_window {
                    return Err(err);
                }
                state.effective_window = next_win;
                state.last_prompt_tokens = Some(next_win);
                emit(AgentEventKind::SubagentStatus {
                    name: state.label.clone(),
                    detail: format!("context overflow, compacting to {}k", next_win / 1000),
                });
            }
            Err(err) => return Err(err),
        }
    }
    bail!("Subagent exceeded overflow retry limit")
}

async fn call_with_heartbeat<F>(
    llm: &LlmClient,
    config: &LlmConfig,
    messages: &[ChatMessage],
    tools: &[Value],
    cancel: &CancellationToken,
    mut on_tick: F,
) -> Result<tnexus_llm::LlmToolResponse>
where
    F: FnMut(),
{
    let fut = llm.chat_with_tools_cancellable(config, messages, tools, cancel.clone());
    tokio::pin!(fut);
    let mut ticker = tokio::time::interval(SUBAGENT_HEARTBEAT_INTERVAL);
    ticker.tick().await;
    loop {
        tokio::select! {
            res = &mut fut => return res,
            _ = ticker.tick() => on_tick(),
        }
    }
}
