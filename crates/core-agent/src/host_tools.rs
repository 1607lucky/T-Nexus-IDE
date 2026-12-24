use std::time::Duration;

use anyhow::Result;
use serde_json::Value;
use tnexus_protocol::AgentEventKind;

use crate::host_bridge::host_ui_enabled;
use crate::tool_loop::ToolContext;
use crate::tools::{fetch, system};

pub async fn dispatch_host_tool<F>(
    ctx: &ToolContext<'_>,
    tool_call_id: &str,
    tool_name: &str,
    args: &Value,
    emit: &mut F,
) -> Result<Option<String>>
where
    F: FnMut(AgentEventKind),
{
    if !host_ui_enabled() {
        return fallback_without_host(ctx, tool_call_id, tool_name, args, emit).await;
    }
    match tool_name {
        "run_command" => Ok(Some(run_host_command(ctx, tool_call_id, args, emit).await?)),
        name if name.starts_with("browser_") => {
            Ok(Some(run_host_browser(ctx, name, args, emit).await?))
        }
        _ => Ok(None),
    }
}

async fn fallback_without_host<F>(
    ctx: &ToolContext<'_>,
    tool_call_id: &str,
    tool_name: &str,
    args: &Value,
    emit: &mut F,
) -> Result<Option<String>>
where
    F: FnMut(AgentEventKind),
{
    match tool_name {
        "run_command" => Ok(Some(
            system::run_command(
                &ctx.workspace_roots[0],
                tool_call_id,
                args,
                ctx.cancel.clone(),
                emit,
            )
            .await?,
        )),
        "browser_navigate" => Ok(Some(fetch::web_fetch(args, ctx.cancel.clone()).await?)),
        "browser_snapshot" | "browser_click" | "browser_type" => Ok(Some(
            "Browser host UI is unavailable in this process. Open the IDE and retry.".to_string(),
        )),
        _ => Ok(None),
    }
}

async fn run_host_command<F>(
    ctx: &ToolContext<'_>,
    tool_call_id: &str,
    args: &Value,
    emit: &mut F,
) -> Result<String>
where
    F: FnMut(AgentEventKind),
{
    let command = args
        .get("command")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();
    let timeout_secs = args
        .get("timeout_secs")
        .and_then(Value::as_u64)
        .unwrap_or(120)
        .clamp(1, 600);
    let command_id = ctx.hosts.next_id("cmd");
    let rx = ctx.hosts.register(&command_id);
    emit(AgentEventKind::CommandExecuteRequested {
        command_id: command_id.clone(),
        command: command.clone(),
        cwd: ctx.workspace_roots[0].to_string_lossy().to_string(),
        timeout_secs,
    });
    if let Some(output) = ctx
        .hosts
        .wait(
            &command_id,
            rx,
            Duration::from_secs(timeout_secs + 5),
            ctx.cancel,
        )
        .await
    {
        return Ok(output);
    }
    if ctx.cancel.is_cancelled() {
        anyhow::bail!("Cancelled");
    }
    system::run_command(
        &ctx.workspace_roots[0],
        tool_call_id,
        args,
        ctx.cancel.clone(),
        emit,
    )
    .await
}

async fn run_host_browser<F>(
    ctx: &ToolContext<'_>,
    tool_name: &str,
    args: &Value,
    emit: &mut F,
) -> Result<String>
where
    F: FnMut(AgentEventKind),
{
    let action_id = ctx.hosts.next_id("browser");
    let rx = ctx.hosts.register(&action_id);
    emit(AgentEventKind::BrowserActionRequested {
        action_id: action_id.clone(),
        action: tool_name.to_string(),
        payload: args.to_string(),
    });
    if let Some(output) = ctx
        .hosts
        .wait(&action_id, rx, Duration::from_secs(25), ctx.cancel)
        .await
    {
        return Ok(output);
    }
    if ctx.cancel.is_cancelled() {
        anyhow::bail!("Cancelled");
    }
    if tool_name == "browser_navigate" {
        return fetch::web_fetch(args, ctx.cancel.clone()).await;
    }
    Ok("Browser host did not respond in time.".to_string())
}

pub async fn read_lints<F>(ctx: &ToolContext<'_>, parsed_args: &Value, emit: &mut F) -> String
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

pub async fn append_edit_diagnostics<F>(
    ctx: &ToolContext<'_>,
    parsed_args: &Value,
    output: &mut String,
    emit: &mut F,
) where
    F: FnMut(AgentEventKind),
{
    if !host_ui_enabled() {
        return;
    }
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
