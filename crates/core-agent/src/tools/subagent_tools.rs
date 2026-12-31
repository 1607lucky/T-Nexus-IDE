use std::path::PathBuf;

use anyhow::{bail, Result};
use serde_json::{json, Value};
use tokio_util::sync::CancellationToken;

use tnexus_protocol::{AgentEventKind, ChatMessage, ChatRole};

use crate::tools::subagent::SubagentPolicy;
use crate::tools::{explore, fs, read_only_tool_definitions, system};

pub const SUBAGENT_READ_TOOLS: &[&str] = &[
    "search_codebase",
    "list_dir",
    "grep_search",
    "read_file",
    "glob_file_search",
    "web_search",
];

pub(crate) struct SubagentToolCtx<'a> {
    pub roots: &'a [PathBuf],
    pub session_id: &'a str,
    pub kind: &'a str,
    pub policy: SubagentPolicy<'a>,
    pub cancel: &'a CancellationToken,
    pub label: &'a str,
}

pub(crate) async fn apply_subagent_tools<F>(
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

pub fn build_subagent_tools(kind: &str) -> Vec<Value> {
    let mut tools: Vec<Value> = read_only_tool_definitions()
        .into_iter()
        .filter(|def| {
            let name = def
                .get("function")
                .and_then(|f| f.get("name"))
                .and_then(Value::as_str)
                .unwrap_or("");
            SUBAGENT_READ_TOOLS.contains(&name)
        })
        .collect();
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

pub(crate) fn push_continuation(history: &mut Vec<ChatMessage>, partial: &str) {
    if !partial.trim().is_empty() {
        history.push(ChatMessage {
            role: ChatRole::Assistant,
            content: partial.to_string(),
            tool_call_id: None,
            tool_calls: None,
            images: None,
            reasoning_content: None,
        });
    }
    history.push(ChatMessage {
        role: ChatRole::User,
        content: "Your previous response was cut off at the output token limit. Continue seamlessly from where you stopped without repeating.".to_string(),
        tool_call_id: None,
        tool_calls: None,
        images: None,
        reasoning_content: None,
    });
}

pub(crate) fn worker_label(args: &Value, task: &str, kind: &str) -> String {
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

pub(crate) fn subagent_history(roots: &[PathBuf], task: &str, kind: &str) -> Vec<ChatMessage> {
    let env_note = crate::history::runtime_env_note(&roots[0]);
    let multi_note = crate::rules::format_multi_root_note(roots);
    let rules_suffix = crate::rules::load_workspace_rules(&roots[0]);
    vec![
        ChatMessage {
            role: ChatRole::System,
            content: format!(
                "{}\nkind={kind}{env_note}{multi_note}{rules_suffix}",
                crate::tools::subagent::SUBAGENT_PROMPT
            ),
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
