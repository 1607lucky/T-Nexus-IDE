use futures_util::future::join_all;
use serde_json::Value;
use tnexus_protocol::{AgentEventKind, ChatMessage, ChatRole, ToolCall};

use crate::loop_guard::ToolLoopGuard;
use crate::tool_loop::{is_read_only_tool, ToolContext};
use crate::tool_support::{parse_tool_args, truncate_streamed_output};
use crate::tools::execute_tool;
use crate::tools::system::search_codebase_semantic;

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
    "todo_read",
];

pub fn is_parallel_call(tc: &ToolCall) -> bool {
    PARALLEL_TOOLS.contains(&tc.function.name.as_str())
}

pub fn take_matching<I: Iterator<Item = ToolCall>>(
    iter: &mut std::iter::Peekable<I>,
    pred: impl Fn(&ToolCall) -> bool,
) -> Vec<ToolCall> {
    let mut batch = Vec::new();
    while iter.peek().is_some_and(&pred) {
        if let Some(tc) = iter.next() {
            batch.push(tc);
        }
    }
    batch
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
    let futs = tool_calls.into_iter().map(|tc| async move {
        let parsed: Value = match parse_tool_args(&tc.function.arguments) {
            Ok(v) => v,
            Err(err) => return (tc, Err(err)),
        };
        if ctx.privacy_mode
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
        let result = match tc.function.name.as_str() {
            "search_codebase" => {
                search_codebase_semantic(
                    ctx.workspace_roots,
                    &parsed,
                    Some(ctx.llm),
                    Some(ctx.config),
                )
                .await
            }
            "todo_read" => {
                Ok(serde_json::to_string(&ctx.todos.list(ctx.session_id)).unwrap_or_default())
            }
            _ => {
                let mut sink = |_ev: AgentEventKind| {};
                execute_tool(
                    crate::tools::ToolExec {
                        roots: ctx.workspace_roots,
                        session_id: ctx.session_id,
                        tool_call_id: &tc.id,
                        tool_name: &tc.function.name,
                        args: &parsed,
                    },
                    ctx.cancel.clone(),
                    &mut sink,
                )
                .await
            }
        };
        (tc, result)
    });
    for (tc, exec_result) in join_all(futs).await {
        if ctx.cancel.is_cancelled() {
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
