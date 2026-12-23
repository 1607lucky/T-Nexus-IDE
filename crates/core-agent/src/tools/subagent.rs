use std::path::PathBuf;

use anyhow::{bail, Result};
use serde_json::{json, Value};
use tokio_util::sync::CancellationToken;

use tnexus_llm::LlmClient;
use tnexus_protocol::{AgentEventKind, ChatMessage, ChatRole, LlmConfig};

use crate::tools::{explore, fs, read_only_tool_definitions, system};

const MAX_SUBAGENT_STEPS: usize = 20;
pub const SUBAGENT_PROMPT: &str = "\
You are a Worker Subagent spawned by T-Nexus IDE's main Agent.
Work only on the delegated task and keep your context focused.
Use dedicated search/list/grep/read tools; prefer parallel read-only calls when useful.
If kind=edit, you may write or edit files; if kind=shell, you may run workspace commands.
When done, return a concise report with concrete findings, file paths, line numbers, and any remaining risks. Do not ask the user questions; report blockers instead.";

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
    let mut history = subagent_history(task, kind);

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
        let resp = run
            .llm
            .chat_with_tools_cancellable(run.config, &history, &tools, cancel.clone())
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
    let mut tools = read_only_tool_definitions();
    if kind == "shell" {
        tools.push(json!({
            "type": "function",
            "function": {
                "name": "run_command",
                "description": "Run a workspace command to reproduce or verify the delegated task.",
                "parameters": {
                    "type": "object",
                    "properties": { "command": { "type": "string" } },
                    "required": ["command"]
                }
            }
        }));
    }
    if kind == "edit" {
        tools.push(json!({
            "type": "function",
            "function": {
                "name": "write_file",
                "description": "Create or overwrite a workspace file. Creates a checkpoint.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "path": { "type": "string" },
                        "content": { "type": "string" }
                    },
                    "required": ["path", "content"]
                }
            }
        }));
        tools.push(json!({
            "type": "function",
            "function": {
                "name": "edit_file",
                "description": "Apply a search/replace edit. Creates a checkpoint.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "path": { "type": "string" },
                        "search": { "type": "string" },
                        "replace": { "type": "string" }
                    },
                    "required": ["path", "search", "replace"]
                }
            }
        }));
        tools.push(json!({
            "type": "function",
            "function": {
                "name": "multi_edit",
                "description": "Apply multiple search/replace edits to one file with a single checkpoint.",
                "parameters": {
                    "type": "object",
                    "properties": {
                        "path": { "type": "string" },
                        "edits": { "type": "array", "items": { "type": "object" } }
                    },
                    "required": ["path", "edits"]
                }
            }
        }));
    }
    tools
}

fn subagent_history(task: &str, kind: &str) -> Vec<ChatMessage> {
    vec![
        ChatMessage {
            role: ChatRole::System,
            content: format!("{SUBAGENT_PROMPT}\nkind={kind}"),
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
    for tc in tool_calls {
        emit(AgentEventKind::SubagentStatus {
            name: ctx.label.to_string(),
            detail: format!("tool {}", tc.function.name),
        });
        let parsed: Value =
            serde_json::from_str(&tc.function.arguments).unwrap_or_else(|_| json!({}));
        let out = run_subagent_tool(ctx, &tc.function.name, &parsed, emit)
            .await
            .unwrap_or_else(|e| format!("Tool error: {e:#}"));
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
        "search_codebase" => system::search_codebase(ctx.roots, parsed).await,
        "list_dir" => explore::list_dir(ctx.roots, parsed),
        "grep_search" => explore::grep_search(ctx.roots, parsed).await,
        "read_file" => crate::tools::read_file_blocking(ctx.roots, parsed).await,
        "glob_file_search" => crate::tools::glob::glob_file_search(ctx.roots, parsed),
        "web_search" => {
            if ctx.policy.privacy_mode {
                bail!("Tool `web_search` is blocked while Privacy Mode is on");
            }
            crate::tools::web::web_search(parsed, ctx.cancel.clone()).await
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
