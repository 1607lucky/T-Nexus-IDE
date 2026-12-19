use std::path::PathBuf;

use serde_json::{json, Value};
use tokio_util::sync::CancellationToken;

use tnexus_llm::LlmClient;
use tnexus_protocol::{AgentEventKind, ChatMessage, ChatRole, LlmConfig, ToolCall};

use crate::approval::ApprovalRegistry;
use crate::diagnostics::DiagnosticsRegistry;
use crate::mcp::McpToolManager;
use crate::tools::execute_tool;
use crate::tools::subagent::run_research_subagent;
use crate::tools::system::search_codebase_semantic;

pub struct ToolContext<'a> {
    pub workspace_roots: &'a [PathBuf],
    pub session_id: &'a str,
    pub plan_only: bool,
    pub auto_run: bool,
    pub llm: &'a LlmClient,
    pub config: &'a LlmConfig,
    pub approvals: &'a ApprovalRegistry,
    pub diagnostics: &'a DiagnosticsRegistry,
    pub mcp: &'a mut McpToolManager,
    pub cancel: &'a CancellationToken,
}

async fn dispatch_single_tool<F>(
    ctx: &mut ToolContext<'_>,
    tool_name: &str,
    parsed_args: &Value,
    emit: &mut F,
) -> anyhow::Result<String>
where
    F: FnMut(AgentEventKind),
{
    if ctx.plan_only
        && !matches!(
            tool_name,
            "search_codebase" | "read_file" | "list_dir" | "grep_search" | "web_search"
        )
    {
        anyhow::bail!("Tool `{tool_name}` is disabled in read-only Plan Mode");
    }
    if tool_name == "run_command" {
        let cmd = parsed_args
            .get("command")
            .and_then(Value::as_str)
            .unwrap_or("");
        if let Some(reason) = ctx
            .approvals
            .require_command_approval(cmd, ctx.auto_run, ctx.cancel, emit)
            .await
        {
            anyhow::bail!(reason);
        }
    }
    if tool_name == "search_codebase" {
        return search_codebase_semantic(
            ctx.workspace_roots,
            parsed_args,
            Some(ctx.llm),
            Some(ctx.config),
        )
        .await;
    }
    if tool_name == "delegate_subagent" {
        return run_research_subagent(
            ctx.llm,
            ctx.config,
            ctx.workspace_roots,
            parsed_args,
            ctx.cancel,
        )
        .await;
    }
    if ctx.mcp.is_mcp_tool(tool_name) {
        return ctx.mcp.call_tool(tool_name, parsed_args, ctx.cancel).await;
    }
    execute_tool(
        ctx.workspace_roots,
        ctx.session_id,
        tool_name,
        parsed_args,
        ctx.cancel.clone(),
        emit,
    )
    .await
}

pub async fn run_tool_calls<F>(
    ctx: &mut ToolContext<'_>,
    tool_calls: Vec<ToolCall>,
    history: &mut Vec<ChatMessage>,
    emit: &mut F,
) -> bool
where
    F: FnMut(AgentEventKind),
{
    for tc in tool_calls {
        if ctx.cancel.is_cancelled() {
            return false;
        }

        let tool_name = tc.function.name.clone();
        let raw_args = tc.function.arguments.clone();
        emit(AgentEventKind::ToolCall {
            tool_name: tool_name.clone(),
            arguments: raw_args.clone(),
        });

        let parsed_args: Value = serde_json::from_str(&raw_args).unwrap_or(json!({}));
        let exec_result = dispatch_single_tool(ctx, &tool_name, &parsed_args, emit).await;

        if ctx.cancel.is_cancelled() {
            return false;
        }

        let (success, mut output) = match exec_result {
            Ok(out) => (true, out),
            Err(err) => (false, format!("Tool error: {err:#}")),
        };

        if success && matches!(tool_name.as_str(), "edit_file" | "write_file") {
            if let Some(file_path) = parsed_args.get("path").and_then(Value::as_str) {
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
        }

        emit(AgentEventKind::ToolResult {
            tool_name,
            success,
            output: output.clone(),
        });

        history.push(ChatMessage {
            role: ChatRole::Tool,
            content: output,
            tool_call_id: Some(tc.id),
            tool_calls: None,
            images: None,
        });
    }
    true
}
