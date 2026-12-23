use std::path::PathBuf;

use anyhow::{bail, Result};
use serde_json::Value;
use tokio_util::sync::CancellationToken;

use tnexus_llm::LlmClient;
use tnexus_protocol::{AgentEventKind, ChatMessage, ChatRole, LlmConfig};

use crate::tools::subagent_tools::{build_subagent_tools, SUBAGENT_READ_TOOLS};
use crate::tools::{explore, fs, system};

const MAX_SUBAGENT_STEPS: usize = 20;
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

/// Runs an isolated subagent loop to keep intermediate exploration out of the main context.
pub async fn run_research_subagent<F>(run: SubagentRun<'_>, emit: &mut F) -> Result<String>
where
    F: FnMut(AgentEventKind),
{
    let args = run.args;
    let roots = run.roots;
    let cancel = run.cancel;
    if crate::sandbox::is_unbound_workspace(&roots[0]) {
        bail!("delegate_subagent is disabled when no project workspace is bound");
    }
    let task = args
        .get("task")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();
    if task.is_empty() {
        bail!("Missing required `task` parameter for delegate_subagent");
    }

    let kind = args
        .get("kind")
        .and_then(Value::as_str)
        .unwrap_or("explore");
    let label = worker_label(args, task, kind);
    let tools = subagent_tools(kind);
    let mut history = subagent_history(roots, task, kind);

    emit(AgentEventKind::SubagentStatus {
        name: label.clone(),
        detail: format!("started ({kind}): {task}"),
    });
    for step in 0..MAX_SUBAGENT_STEPS {
        if cancel.is_cancelled() {
            bail!("Cancelled");
        }
        emit(AgentEventKind::SubagentStatus {
            name: label.clone(),
            detail: format!("step {}/{}", step + 1, MAX_SUBAGENT_STEPS),
        });
        let budget =
            crate::history_budget::HistoryBudget::from_window(run.config.context_window_tokens);
        let budgeted = crate::context_budget::prune_history_for_budget(&history, budget);
        let resp = run
            .llm
            .chat_with_tools_cancellable(run.config, &budgeted, &tools, cancel.clone())
            .await?;
        if resp.tool_calls.is_empty() {
            emit(AgentEventKind::SubagentStatus {
                name: label.clone(),
                detail: "finished".to_string(),
            });
            return Ok(if resp.content.trim().is_empty() {
                "Subagent finished with no findings.".to_string()
            } else {
                resp.content
            });
        }
        history.push(ChatMessage {
            role: ChatRole::Assistant,
            content: resp.content,
            tool_call_id: None,
            tool_calls: Some(resp.tool_calls.clone()),
            images: None,
            reasoning_content: Some(resp.reasoning_content.clone()).filter(|text| !text.is_empty()),
        });
        apply_subagent_tools(
            &SubagentToolCtx {
                roots,
                session_id: run.session_id,
                kind,
                policy: run.policy,
                cancel,
                label: &label,
            },
            resp.tool_calls,
            &mut history,
            emit,
        )
        .await;
    }

    Ok("Subagent reached step limit; partial exploration complete.".to_string())
}

fn worker_label(args: &Value, task: &str, kind: &str) -> String {
    if let Some(name) = args
        .get("name")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        return name.chars().take(48).collect();
    }
    let brief: String = task.chars().take(40).collect();
    format!("{kind} · {brief}")
}

fn subagent_tools(kind: &str) -> Vec<Value> {
    build_subagent_tools(kind)
}

fn subagent_history(roots: &[PathBuf], task: &str, kind: &str) -> Vec<ChatMessage> {
    let env_note = crate::history::runtime_env_note(&roots[0]);
    let multi_note = crate::rules::format_multi_root_note(roots);
    let rules_suffix = crate::rules::load_workspace_rules(&roots[0]);
    vec![
        ChatMessage {
            role: ChatRole::System,
            content: format!("{SUBAGENT_PROMPT}\nkind={kind}{env_note}{multi_note}{rules_suffix}"),
            tool_call_id: None,
            tool_calls: None,
            images: None,
            reasoning_content: None,
        },
        ChatMessage {
            role: ChatRole::User,
            content: task.to_string(),
            tool_call_id: None,
            tool_calls: None,
            images: None,
            reasoning_content: None,
        },
    ]
}

async fn apply_subagent_tools<F>(
    ctx: &SubagentToolCtx<'_>,
    tool_calls: Vec<tnexus_protocol::ToolCall>,
    history: &mut Vec<ChatMessage>,
    emit: &mut F,
) where
    F: FnMut(AgentEventKind),
{
    let all_read = tool_calls.len() > 1
        && tool_calls
            .iter()
            .all(|tc| SUBAGENT_READ_TOOLS.contains(&tc.function.name.as_str()));
    if all_read {
        for tc in &tool_calls {
            emit(AgentEventKind::SubagentStatus {
                name: ctx.label.to_string(),
                detail: format!("tool {}", tc.function.name),
            });
        }
        let mut futs = Vec::with_capacity(tool_calls.len());
        for tc in tool_calls {
            let roots = ctx.roots;
            let privacy = ctx.policy.privacy_mode;
            let cancel = ctx.cancel;
            futs.push(async move {
                let out = match crate::tool_support::parse_tool_args(&tc.function.arguments) {
                    Ok(parsed) => {
                        run_subagent_read(roots, privacy, cancel, &tc.function.name, &parsed)
                            .await
                            .unwrap_or_else(|e| format!("Tool error: {e:#}"))
                    }
                    Err(e) => format!("Tool error: {e:#}"),
                };
                (tc.id, out)
            });
        }
        for (id, out) in futures_util::future::join_all(futs).await {
            history.push(ChatMessage {
                role: ChatRole::Tool,
                content: out,
                tool_call_id: Some(id),
                tool_calls: None,
                images: None,
                reasoning_content: None,
            });
        }
        return;
    }

    for tc in tool_calls {
        emit(AgentEventKind::SubagentStatus {
            name: ctx.label.to_string(),
            detail: format!("tool {}", tc.function.name),
        });
        let out = match crate::tool_support::parse_tool_args(&tc.function.arguments) {
            Ok(parsed) => run_subagent_tool(ctx, &tc.function.name, &parsed, emit)
                .await
                .unwrap_or_else(|e| format!("Tool error: {e:#}")),
            Err(e) => format!("Tool error: {e:#}"),
        };
        history.push(ChatMessage {
            role: ChatRole::Tool,
            content: out,
            tool_call_id: Some(tc.id),
            tool_calls: None,
            images: None,
            reasoning_content: None,
        });
    }
}

async fn run_subagent_read(
    roots: &[PathBuf],
    privacy_mode: bool,
    cancel: &CancellationToken,
    name: &str,
    parsed: &Value,
) -> Result<String> {
    match name {
        "search_codebase" => system::search_codebase(roots, parsed).await,
        "list_dir" => explore::list_dir(roots, parsed),
        "grep_search" => explore::grep_search(roots, parsed).await,
        "read_file" => crate::tools::read_file_blocking(roots, parsed).await,
        "glob_file_search" => crate::tools::glob::glob_file_search(roots, parsed),
        "web_search" => {
            if privacy_mode {
                bail!("Tool `web_search` is blocked while Privacy Mode is on");
            }
            crate::tools::web::web_search(parsed, cancel.clone()).await
        }
        other => bail!("Tool `{other}` not allowed in subagent"),
    }
}

struct SubagentToolCtx<'a> {
    roots: &'a [PathBuf],
    session_id: &'a str,
    kind: &'a str,
    policy: SubagentPolicy<'a>,
    cancel: &'a CancellationToken,
    label: &'a str,
}

async fn run_subagent_tool<F>(
    ctx: &SubagentToolCtx<'_>,
    name: &str,
    parsed: &Value,
    emit: &mut F,
) -> Result<String>
where
    F: FnMut(AgentEventKind),
{
    match name {
        "search_codebase" | "list_dir" | "grep_search" | "read_file" | "glob_file_search"
        | "web_search" => {
            run_subagent_read(ctx.roots, ctx.policy.privacy_mode, ctx.cancel, name, parsed).await
        }
        "run_command" if ctx.kind == "shell" => {
            check_subagent_shell(ctx, parsed)?;
            crate::tools::system::run_command(&ctx.roots[0], "", parsed, ctx.cancel.clone(), emit)
                .await
        }
        "write_file" | "edit_file" | "multi_edit" if ctx.kind == "edit" => {
            check_subagent_write(ctx, name, parsed)?;
            match name {
                "write_file" => fs::write_file(ctx.roots, ctx.session_id, parsed, emit),
                "edit_file" => fs::edit_file(ctx.roots, ctx.session_id, parsed, emit),
                _ => fs::multi_edit(ctx.roots, ctx.session_id, parsed, emit),
            }
        }
        other => Err(anyhow::anyhow!("Tool `{other}` not allowed in subagent")),
    }
}

fn check_subagent_shell(ctx: &SubagentToolCtx<'_>, parsed: &Value) -> Result<()> {
    let cmd = parsed.get("command").and_then(Value::as_str).unwrap_or("");
    if crate::approval::matches_rule(cmd, ctx.policy.deny_commands) {
        bail!("Command blocked by deny list");
    }
    if crate::approval::is_dangerous_command(cmd)
        || crate::safe_cmd::sensitive_shell_reason(cmd).is_some()
    {
        bail!("Dangerous or sensitive command is blocked inside subagent; return this blocker to the main agent so it can request user approval.");
    }
    let pre_allowed = ctx.policy.allow_shell_auto
        || crate::approval::matches_rule(cmd, ctx.policy.allow_commands)
        || (!ctx.policy.manual_mode && crate::safe_cmd::is_readonly_shell_command(cmd));
    if !pre_allowed {
        bail!("Command requires user approval; return this blocker to the main agent.");
    }
    Ok(())
}

fn check_subagent_write(ctx: &SubagentToolCtx<'_>, name: &str, parsed: &Value) -> Result<()> {
    if ctx.policy.manual_mode {
        bail!("Write `{name}` requires user approval in Manual Mode; return this blocker to the main agent.");
    }
    let label = parsed.get("path").and_then(Value::as_str).unwrap_or(name);
    let key = format!("write:{name}:{label}");
    if crate::approval::matches_rule(&key, ctx.policy.deny_commands) {
        bail!("Write operation blocked by deny list");
    }
    Ok(())
}

pub fn subagent_prompt() -> &'static str {
    SUBAGENT_PROMPT
}

pub fn subagent_tool_definitions() -> Vec<Value> {
    subagent_tools("edit")
}
