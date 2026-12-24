use futures_util::stream::FuturesUnordered;
use futures_util::StreamExt;
use tokio::sync::mpsc;

use tnexus_protocol::{AgentEventKind, ChatMessage, ChatRole, ToolCall};

use crate::loop_guard::ToolLoopGuard;
use crate::tool_loop::{ToolContext, ToolRunOutcome};
use crate::tool_support::{parse_tool_args, truncate_streamed_output};
use crate::tools::subagent::{run_research_subagent, SubagentPolicy, SubagentRun};

const MAX_PARALLEL_SUBAGENTS: usize = 4;

pub fn is_delegate_call(tc: &ToolCall) -> bool {
    tc.function.name == "delegate_subagent"
}

#[cfg(test)]
pub fn can_run_parallel_delegates(tool_calls: &[ToolCall]) -> bool {
    tool_calls.len() > 1 && tool_calls.iter().all(is_delegate_call)
}

pub async fn run_parallel_delegates<F>(
    ctx: &ToolContext<'_>,
    tool_calls: Vec<ToolCall>,
    history: &mut Vec<ChatMessage>,
    loop_guard: &mut ToolLoopGuard,
    emit: &mut F,
) -> ToolRunOutcome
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
    loop_guard.note_tool("delegate_subagent", "");
    let total = tool_calls.len();
    let mut results: Vec<Option<CallResult>> = (0..total).map(|_| None).collect();
    let mut start = 0;
    while start < total {
        if ctx.cancel.is_cancelled() {
            return ToolRunOutcome::Cancelled;
        }
        let end = (start + MAX_PARALLEL_SUBAGENTS).min(total);
        let chunk: Vec<(usize, ToolCall)> = tool_calls[start..end]
            .iter()
            .cloned()
            .enumerate()
            .map(|(offset, tc)| (start + offset, tc))
            .collect();
        for (idx, result) in run_chunk(ctx, chunk, emit).await {
            results[idx] = Some(result);
        }
        start = end;
    }
    if ctx.cancel.is_cancelled() {
        return ToolRunOutcome::Cancelled;
    }
    for result in results.into_iter().flatten() {
        emit(AgentEventKind::ToolResult {
            tool_call_id: result.tool_call_id.clone(),
            tool_name: result.tool_name.clone(),
            success: result.success,
            output: truncate_streamed_output(&result.output),
        });
        history.push(ChatMessage {
            role: ChatRole::Tool,
            content: result.output,
            tool_call_id: Some(result.tool_call_id),
            tool_calls: None,
            images: None,
            reasoning_content: None,
        });
    }
    ToolRunOutcome::Completed
}

struct CallResult {
    tool_call_id: String,
    tool_name: String,
    success: bool,
    output: String,
}

async fn run_chunk<F>(
    ctx: &ToolContext<'_>,
    chunk: Vec<(usize, ToolCall)>,
    emit: &mut F,
) -> Vec<(usize, CallResult)>
where
    F: FnMut(AgentEventKind),
{
    let total = chunk.len();
    let (tx, mut rx) = mpsc::unbounded_channel::<AgentEventKind>();
    let llm = ctx.llm;
    let config = ctx.config;
    let roots = ctx.workspace_roots;
    let session_id = ctx.session_id;
    let policy = SubagentPolicy::from_tool_ctx(ctx);
    let cancel = ctx.cancel;
    let mut futures = FuturesUnordered::new();
    for (idx, tc) in chunk {
        let tx = tx.clone();
        let tool_call_id = tc.id.clone();
        let tool_name = tc.function.name.clone();
        let parsed = parse_tool_args(&tc.function.arguments);
        futures.push(async move {
            let result = match parsed {
                Ok(args) => {
                    let mut sink = |ev: AgentEventKind| {
                        let _ = tx.send(ev);
                    };
                    run_research_subagent(
                        SubagentRun {
                            llm,
                            config,
                            roots,
                            session_id,
                            args: &args,
                            policy,
                            cancel,
                        },
                        &mut sink,
                    )
                    .await
                }
                Err(err) => Err(err),
            };
            let (success, output) = match result {
                Ok(out) => (true, out),
                Err(err) => (false, format!("Tool error: {err:#}")),
            };
            (
                idx,
                CallResult {
                    tool_call_id,
                    tool_name,
                    success,
                    output,
                },
            )
        });
    }
    drop(tx);
    let mut out = Vec::with_capacity(total);
    while out.len() < total {
        tokio::select! {
            Some(ev) = rx.recv() => emit(ev),
            Some(done) = futures.next() => out.push(done),
        }
    }
    while let Ok(ev) = rx.try_recv() {
        emit(ev);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use tnexus_protocol::ToolCallFunction;

    fn call(name: &str) -> ToolCall {
        ToolCall {
            id: "c1".to_string(),
            call_type: "function".to_string(),
            function: ToolCallFunction {
                name: name.to_string(),
                arguments: "{}".to_string(),
            },
        }
    }

    #[test]
    fn detects_multiple_delegate_calls_only() {
        assert!(can_run_parallel_delegates(&[
            call("delegate_subagent"),
            call("delegate_subagent")
        ]));
        assert!(!can_run_parallel_delegates(&[call("delegate_subagent")]));
        assert!(!can_run_parallel_delegates(&[
            call("delegate_subagent"),
            call("read_file")
        ]));
    }
}
