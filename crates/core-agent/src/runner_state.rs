//! Per-run mutable state for the agent loop (history, loop guard, real LLM
//! usage) and the single-step driver that ties budgeting, streaming, and tool
//! execution together.

use std::path::PathBuf;

use serde_json::Value;
use tokio_util::sync::CancellationToken;

use tnexus_llm::LlmClient;
use tnexus_protocol::{AgentEventKind, AgentRunParams, ChatMessage, ChatRole};

use crate::context_budget::prepare_budgeted_history_with_usage;
use crate::history::{build_initial_history, inject_steers};
use crate::loop_guard::ToolLoopGuard;
use crate::runner::{emit_cancelled, emit_llm_failure, finish_text_turn, AgentRunner};
use crate::tool_loop::{run_tool_calls, ToolContext, ToolRunOutcome};

/// Mutable state carried across agent-loop steps.
pub struct RunLoopState {
    pub history: Vec<ChatMessage>,
    pub loop_guard: ToolLoopGuard,
    pub last_prompt_tokens: Option<u64>,
}

impl RunLoopState {
    pub fn new(workspace_roots: &[PathBuf], params: &AgentRunParams) -> Self {
        Self {
            history: build_initial_history(workspace_roots, params),
            loop_guard: ToolLoopGuard::new(),
            last_prompt_tokens: None,
        }
    }

    /// Runs one agent step (LLM call + tool batch). Returns `false` when the
    /// loop must stop (cancelled, failed, finished, or loop-guard tripped).
    #[allow(clippy::too_many_arguments)]
    pub async fn step<F>(
        &mut self,
        runner: &AgentRunner,
        params: &AgentRunParams,
        workspace_roots: &[PathBuf],
        ctx: &mut ToolContext<'_>,
        tools: &mut Vec<Value>,
        emit: &mut F,
    ) -> bool
    where
        F: FnMut(AgentEventKind) + Send,
    {
        let cancel = &ctx.cancel;
        inject_steers(
            runner.steers().as_ref(),
            &params.request_id,
            &mut self.history,
        );
        let budgeted = budget_history(
            runner.llm(),
            &params.config,
            &mut self.history,
            self.last_prompt_tokens,
            cancel,
            emit,
        )
        .await;
        let response = match runner
            .stream_step(&params.config, &budgeted, tools, cancel, emit)
            .await
        {
            Ok(resp) => resp,
            Err(err) => {
                emit_llm_failure(cancel, emit, err);
                return false;
            }
        };
        if response.prompt_tokens > 0 {
            self.last_prompt_tokens = Some(response.prompt_tokens as u64);
        }
        emit(AgentEventKind::Usage {
            prompt_tokens: response.prompt_tokens,
            completion_tokens: response.completion_tokens,
        });
        if response.tool_calls.is_empty() || tools.is_empty() {
            finish_text_turn(
                runner,
                params,
                workspace_roots,
                cancel,
                emit,
                &response.content,
            )
            .await;
            return false;
        }
        if let Some(reason) = self.loop_guard.observe_step(&response.tool_calls) {
            emit(AgentEventKind::Error { message: reason });
            emit(AgentEventKind::Done);
            return false;
        }
        self.history.push(ChatMessage {
            role: ChatRole::Assistant,
            content: response.content,
            tool_call_id: None,
            tool_calls: Some(response.tool_calls.clone()),
            images: None,
            reasoning_content: Some(response.reasoning_content.clone())
                .filter(|text| !text.is_empty()),
        });
        let outcome = run_tool_calls(
            ctx,
            response.tool_calls,
            &mut self.history,
            &mut self.loop_guard,
            emit,
        )
        .await;
        if outcome == ToolRunOutcome::Cancelled {
            emit_cancelled(emit);
            return false;
        }
        if outcome == ToolRunOutcome::Rejected {
            tools.clear();
        }
        true
    }
}

async fn budget_history<F>(
    llm: &LlmClient,
    config: &tnexus_protocol::LlmConfig,
    history: &mut Vec<ChatMessage>,
    last_prompt_tokens: Option<u64>,
    cancel: &CancellationToken,
    emit: &mut F,
) -> Vec<ChatMessage>
where
    F: FnMut(AgentEventKind),
{
    prepare_budgeted_history_with_usage(llm, config, history, last_prompt_tokens, cancel, |phase| {
        emit(AgentEventKind::Status {
            phase: phase.to_string(),
        })
    })
    .await
}
