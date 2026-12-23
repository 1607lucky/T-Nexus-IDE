use serde_json::Value;
use tnexus_protocol::{AgentEventKind, ChatMessage, ChatRole, ToolCall};

use crate::loop_guard::ToolLoopGuard;
use crate::tool_loop::{is_read_only_tool, ToolContext};
use crate::tool_support::{parse_tool_args, truncate_streamed_output};
use crate::tools::execute_tool;

const PARALLEL_TOOLS: &[&str] = &[
    "search_codebase",
    "read_file",
    "list_dir",
    "grep_search",
    "web_search",
    "web_fetch",
    "glob_file_search",
    "fetch_rules",
    "read_skill",
];

pub fn can_parallelize(tool_calls: &[ToolCall]) -> bool {
    tool_calls.len() > 1
        && tool_calls
            .iter()
            .all(|tc| PARALLEL_TOOLS.contains(&tc.function.name.as_str()))
}

pub async fn run_readonly_parallel<F>(
    ctx: &ToolContext<'_>,
    tool_calls: Vec<ToolCall>,
    history: &mut Vec<ChatMessage>,
    loop_guard: &mut ToolLoopGuard,
    emit: &mut F,
) -> bool
where
    F: FnMut(AgentEventKind),
{
    for tc in &tool_calls {
        emit(AgentEventKind::ToolCall {
            tool_call_id: tc.id.clone(),
            tool_name: tc.function.name.clone(),
            arguments: tc.function.arguments.clone(),
        });
    }
    let mut handles = Vec::new();
    for tc in tool_calls {
        if ctx.cancel.is_cancelled() {
            return false;
        }
        let roots = ctx.workspace_roots.to_vec();
        let session_id = ctx.session_id.to_string();
        let cancel = ctx.cancel.clone();
        let privacy_mode = ctx.privacy_mode;
        handles.push(tokio::spawn(async move {
            let parsed: Value = match parse_tool_args(&tc.function.arguments) {
                Ok(v) => v,
                Err(err) => return (tc, Err(err)),
            };
            let mut sink = |_ev: AgentEventKind| {};
            if privacy_mode
                && matches!(
                    tc.function.name.as_str(),
                    "web_search" | "web_fetch" | "browser_navigate"
                )
            {
                return (
                    tc,
                    Err(anyhow::anyhow!("Tool is blocked while Privacy Mode is on")),
                );
            }
            let result = execute_tool(
                crate::tools::ToolExec {
                    roots: &roots,
                    session_id: &session_id,
                    tool_call_id: &tc.id,
                    tool_name: &tc.function.name,
                    args: &parsed,
                },
                cancel,
                &mut sink,
            )
            .await;
            (tc, result)
        }));
    }
    let mut iter = handles.into_iter();
    while let Some(handle) = iter.next() {
        let Ok((tc, exec_result)) = handle.await else {
            abort_all(iter);
            return false;
        };
        if ctx.cancel.is_cancelled() {
            abort_all(iter);
            return false;
        }
        let (success, output) = finalize_parallel_output(loop_guard, &tc, exec_result);
        emit(AgentEventKind::ToolResult {
            tool_call_id: tc.id.clone(),
            tool_name: tc.function.name,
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
    }
    true
}

fn abort_all<T>(handles: impl IntoIterator<Item = tokio::task::JoinHandle<T>>) {
    for h in handles {
        h.abort();
    }
}

fn finalize_parallel_output(
    loop_guard: &mut ToolLoopGuard,
    tc: &ToolCall,
    exec_result: anyhow::Result<String>,
) -> (bool, String) {
    let repeats = loop_guard.note_tool(&tc.function.name, &tc.function.arguments);
    let (success, mut output) = match exec_result {
        Ok(out) => (true, out),
        Err(err) => (false, format!("Tool error: {err:#}")),
    };
    loop_guard.annotate(
        &tc.function.name,
        &tc.function.arguments,
        success,
        repeats,
        &mut output,
    );
    (success, output)
}

pub fn blocked_in_readonly(ctx: &ToolContext<'_>, tool_name: &str) -> bool {
    (ctx.plan_only || ctx.ask_only) && !is_read_only_tool(tool_name)
}
