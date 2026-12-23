use std::path::PathBuf;

use serde_json::{json, Value};
use tokio_util::sync::CancellationToken;

use tnexus_llm::LlmClient;
use tnexus_protocol::{AgentEventKind, ChatMessage, ChatRole, LlmConfig, ToolCall};

use crate::approval::{gate_mcp_tool, gate_write_tool, ApprovalRegistry, ApprovalRejected};
use crate::diagnostics::DiagnosticsRegistry;
use crate::hooks::run_hooks;
use crate::host_bridge::HostRegistry;
use crate::loop_guard::ToolLoopGuard;
use crate::mcp::McpToolManager;
use crate::questions::QuestionRegistry;
use crate::todos::TodoStore;
use crate::tool_parallel::{blocked_in_readonly, can_parallelize, run_readonly_parallel};
pub use crate::tool_support::is_read_only_tool;
use crate::tool_support::{
    count_recent_failures, handle_shell_detached, is_network_tool, is_write_tool, parse_tool_args,
    truncate_streamed_output,
};
use crate::tools::execute_tool;
use crate::tools::subagent::run_research_subagent;
use crate::tools::system::search_codebase_semantic;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ToolRunOutcome {
    Completed,
    Cancelled,
    Rejected,
}

pub struct ToolContext<'a> {
    pub workspace_roots: &'a [PathBuf],
    pub session_id: &'a str,
    pub request_id: &'a str,
    pub plan_only: bool,
    pub ask_only: bool,
    pub manual_mode: bool,
    pub auto_run: bool,
    pub permission_mode: &'a str,
    pub allow_commands: &'a [String],
    pub deny_commands: &'a [String],
    pub privacy_mode: bool,
    pub llm: &'a LlmClient,
    pub config: &'a LlmConfig,
    pub approvals: &'a ApprovalRegistry,
    pub diagnostics: &'a DiagnosticsRegistry,
    pub hosts: &'a HostRegistry,
    pub questions: &'a QuestionRegistry,
    pub todos: &'a TodoStore,
    pub mcp: &'a mut McpToolManager,
    pub cancel: &'a CancellationToken,
}

async fn dispatch_single_tool<F>(
    ctx: &mut ToolContext<'_>,
    tool_call_id: &str,
    tool_name: &str,
    parsed_args: &Value,
    emit: &mut F,
) -> anyhow::Result<String>
where
    F: FnMut(AgentEventKind),
{
    if blocked_in_readonly(ctx, tool_name) {
        anyhow::bail!("Tool `{tool_name}` is disabled in read-only mode");
    }
    if crate::sandbox::is_unbound_workspace(&ctx.workspace_roots[0])
        && !crate::tools::is_allowed_in_unbound(tool_name, ctx.plan_only || ctx.ask_only)
    {
        anyhow::bail!("Tool `{tool_name}` is disabled when no project workspace is bound");
    }
    if ctx.privacy_mode && (is_network_tool(tool_name) || ctx.mcp.is_mcp_tool(tool_name)) {
        anyhow::bail!("Tool `{tool_name}` is blocked while Privacy Mode is on");
    }
    run_hooks(
        &ctx.workspace_roots[0],
        "pre_tool",
        &format!("{}:{}", ctx.request_id, tool_name),
        ctx.cancel,
    )
    .await;
    if is_write_tool(tool_name) {
        gate_write_tool(ctx, tool_call_id, tool_name, parsed_args, emit).await?;
    }
    if tool_name == "run_command" || tool_name == "run_background" {
        if let Some(out) =
            handle_shell_detached(ctx, tool_call_id, tool_name, parsed_args, emit).await?
        {
            return Ok(out);
        }
    }
    if tool_name == "write_job_stdin" {
        let input = parsed_args
            .get("input")
            .and_then(Value::as_str)
            .unwrap_or("");
        let stdin_args = json!({ "command": input });
        crate::approval::gate_shell_tool(ctx, tool_call_id, &stdin_args, emit, None).await?;
    }
    if let Some(out) =
        dispatch_builtin_tool(ctx, tool_call_id, tool_name, parsed_args, emit).await?
    {
        return Ok(out);
    }
    execute_tool(
        crate::tools::ToolExec {
            roots: ctx.workspace_roots,
            session_id: ctx.session_id,
            tool_call_id,
            tool_name,
            args: parsed_args,
        },
        ctx.cancel.clone(),
        emit,
    )
    .await
}

async fn dispatch_builtin_tool<F>(
    ctx: &mut ToolContext<'_>,
    tool_call_id: &str,
    tool_name: &str,
    parsed_args: &Value,
    emit: &mut F,
) -> anyhow::Result<Option<String>>
where
    F: FnMut(AgentEventKind),
{
    match tool_name {
        "search_codebase" => Ok(Some(
            search_codebase_semantic(
                ctx.workspace_roots,
                parsed_args,
                Some(ctx.llm),
                Some(ctx.config),
            )
            .await?,
        )),
        "delegate_subagent" => Ok(Some(
            run_research_subagent(
                crate::tools::subagent::SubagentRun {
                    llm: ctx.llm,
                    config: ctx.config,
                    roots: ctx.workspace_roots,
                    session_id: ctx.session_id,
                    args: parsed_args,
                    policy: crate::tools::subagent::SubagentPolicy::from_tool_ctx(ctx),
                    cancel: ctx.cancel,
                },
                emit,
            )
            .await?,
        )),
        "ask_question" => Ok(Some(ask_user(ctx, parsed_args, emit).await?)),
        "todo_write" => {
            let items = ctx.todos.write(ctx.session_id, parsed_args);
            emit(AgentEventKind::TodoUpdated {
                items: items.clone(),
            });
            Ok(Some(serde_json::to_string(&items).unwrap_or_default()))
        }
        "todo_read" => Ok(Some(
            serde_json::to_string(&ctx.todos.list(ctx.session_id)).unwrap_or_default(),
        )),
        "generate_image" => Ok(Some(
            crate::tools::image::generate_image(
                ctx.workspace_roots,
                ctx.session_id,
                parsed_args,
                ctx.config,
                ctx.cancel,
                emit,
            )
            .await?,
        )),
        "read_lints" => Ok(Some(read_lints(ctx, parsed_args, emit).await)),
        "mcp_list_resources" => Ok(Some(ctx.mcp.list_all_resources(ctx.cancel).await?)),
        "mcp_read_resource" => Ok(Some(ctx.mcp.read_resource(parsed_args, ctx.cancel).await?)),
        "mcp_list_prompts" => Ok(Some(ctx.mcp.list_all_prompts(ctx.cancel).await?)),
        "run_command" | "browser_navigate" | "browser_snapshot" | "browser_click"
        | "browser_type" => {
            crate::host_tools::dispatch_host_tool(ctx, tool_call_id, tool_name, parsed_args, emit)
                .await
        }
        _ if ctx.mcp.is_mcp_tool(tool_name) => {
            gate_mcp_tool(ctx, tool_call_id, tool_name, emit).await?;
            Ok(Some(
                ctx.mcp
                    .call_tool(tool_name, parsed_args, ctx.cancel)
                    .await?,
            ))
        }
        _ => Ok(None),
    }
}

async fn read_lints<F>(ctx: &ToolContext<'_>, parsed_args: &Value, emit: &mut F) -> String
where
    F: FnMut(AgentEventKind),
{
    let path = parsed_args
        .get("path")
        .and_then(Value::as_str)
        .unwrap_or(".");
    ctx.diagnostics
        .request_file_diagnostics(path, ctx.cancel, emit)
        .await
        .unwrap_or_else(|| "No diagnostics returned.".to_string())
}

async fn ask_user<F>(ctx: &ToolContext<'_>, args: &Value, emit: &mut F) -> anyhow::Result<String>
where
    F: FnMut(AgentEventKind),
{
    let prompt = args
        .get("prompt")
        .and_then(Value::as_str)
        .unwrap_or("Please clarify")
        .to_string();
    let options = args
        .get("options")
        .and_then(Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(Value::as_str)
                .map(str::to_string)
                .collect::<Vec<_>>()
        })
        .unwrap_or_default();
    let question_id = ctx.questions.next_id();
    let rx = ctx.questions.register(&question_id);
    emit(AgentEventKind::QuestionRequired {
        question_id: question_id.clone(),
        prompt,
        options,
    });
    Ok(ctx.questions.wait(&question_id, rx, ctx.cancel).await)
}

pub async fn run_tool_calls<F>(
    ctx: &mut ToolContext<'_>,
    tool_calls: Vec<ToolCall>,
    history: &mut Vec<ChatMessage>,
    loop_guard: &mut ToolLoopGuard,
    emit: &mut F,
) -> ToolRunOutcome
where
    F: FnMut(AgentEventKind),
{
    let unbound = crate::sandbox::is_unbound_workspace(&ctx.workspace_roots[0]);
    if !unbound && crate::subagent_pool::can_run_parallel_delegates(&tool_calls) {
        return crate::subagent_pool::run_parallel_delegates(
            ctx, tool_calls, history, loop_guard, emit,
        )
        .await;
    }
    if !unbound && can_parallelize(&tool_calls) {
        return if run_readonly_parallel(ctx, tool_calls, history, loop_guard, emit).await {
            ToolRunOutcome::Completed
        } else {
            ToolRunOutcome::Cancelled
        };
    }
    let mut remaining = tool_calls.into_iter();
    while let Some(tc) = remaining.next() {
        if ctx.cancel.is_cancelled() {
            return ToolRunOutcome::Cancelled;
        }
        if run_single_tool(ctx, tc, history, loop_guard, emit).await {
            crate::tool_support::skip_remaining_tools(remaining, history);
            return ToolRunOutcome::Rejected;
        }
    }
    ToolRunOutcome::Completed
}

async fn run_single_tool<F>(
    ctx: &mut ToolContext<'_>,
    tc: ToolCall,
    history: &mut Vec<ChatMessage>,
    loop_guard: &mut ToolLoopGuard,
    emit: &mut F,
) -> bool
where
    F: FnMut(AgentEventKind),
{
    let tool_name = tc.function.name.clone();
    let raw_args = tc.function.arguments.clone();
    emit(AgentEventKind::ToolCall {
        tool_call_id: tc.id.clone(),
        tool_name: tool_name.clone(),
        arguments: raw_args.clone(),
    });
    let repeats = loop_guard.note_tool(&tool_name, &raw_args);
    let (parsed_args, exec_result) = match parse_tool_args(&raw_args) {
        Ok(parsed) => {
            let res = dispatch_single_tool(ctx, &tc.id, &tool_name, &parsed, emit).await;
            (parsed, res)
        }
        Err(err) => (json!({}), Err(err)),
    };
    if ctx.cancel.is_cancelled() {
        return false;
    }
    let (rejected, managed_retry, success, mut output) = match exec_result {
        Ok(out) => (false, false, true, out),
        Err(err) => {
            let approval = err.downcast_ref::<ApprovalRejected>();
            let managed = approval.is_some_and(|a| a.managed_retry);
            let rejected = approval.is_some_and(|a| !a.managed_retry);
            (rejected, managed, false, format!("Tool error: {err:#}"))
        }
    };
    if managed_retry {
        output.push_str("\n\n[Hint] The user requires this operation to run as a managed background job. Retry it with `run_background`, or rewrite it as a manageable foreground command (remove `&`, `nohup`, `setsid`, `disown`, `subprocess.Popen`, `start_new_session`).");
    } else if rejected {
        output.push_str("\n\n[Hint] The user rejected this operation. Stop calling tools in this turn, finish with a concise text reply, and wait for the user's next instruction.");
    }
    if !success && count_recent_failures(history, &tool_name) >= 2 {
        output.push_str("\n\n[Hint] This tool has failed multiple times consecutively. Please inspect the error carefully and try a different approach or arguments.");
    }
    if success
        && matches!(
            tool_name.as_str(),
            "edit_file" | "multi_edit" | "write_file"
        )
    {
        append_edit_diagnostics(ctx, &parsed_args, &mut output, emit).await;
    }
    loop_guard.annotate(&tool_name, &raw_args, success, repeats, &mut output);
    crate::hooks::run_hooks(&ctx.workspace_roots[0], "post_tool", &tool_name, ctx.cancel).await;
    if matches!(tool_name.as_str(), "run_background" | "await_job") {
        let streamed = truncate_streamed_output(&output);
        for chunk in streamed.as_bytes().chunks(800) {
            emit(AgentEventKind::ToolOutputDelta {
                tool_call_id: tc.id.clone(),
                delta: String::from_utf8_lossy(chunk).to_string(),
            });
        }
    }
    emit(AgentEventKind::ToolResult {
        tool_call_id: tc.id.clone(),
        tool_name,
        success,
        output: truncate_streamed_output(&output),
    });
    history.push(ChatMessage {
        role: ChatRole::Tool,
        content: output,
        tool_call_id: Some(tc.id),
        tool_calls: None,
        images: None,
        reasoning_content: None,
    });
    rejected
}

async fn append_edit_diagnostics<F>(
    ctx: &ToolContext<'_>,
    parsed_args: &Value,
    output: &mut String,
    emit: &mut F,
) where
    F: FnMut(AgentEventKind),
{
    let Some(file_path) = parsed_args.get("path").and_then(Value::as_str) else {
        return;
    };
    if let Some(diag) = ctx
        .diagnostics
        .request_file_diagnostics(file_path, ctx.cancel, emit)
        .await
    {
        output.push_str("\n\n[LSP Diagnostics after edit]\n");
        output.push_str(&diag);
        output.push_str("\nPlease fix these diagnostics before finishing.");
    }
}
