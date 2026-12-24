//! Per-run mutable state for the agent loop (history, loop guard, real LLM
//! usage) and the single-step driver that ties budgeting, streaming, and tool
//! execution together.

use std::path::PathBuf;

use serde_json::Value;
use tokio_util::sync::CancellationToken;

use tnexus_llm::LlmClient;
use tnexus_protocol::{
    is_context_overflow_error, parse_context_limit_from_error, resolve_context_window,
    AgentEventKind, AgentRunParams, ChatMessage, ChatRole, LlmConfig,
};

use crate::context_budget::prepare_budgeted_history_with_usage;
use crate::history::{build_initial_history, inject_steers};
use crate::loop_guard::ToolLoopGuard;
use crate::runner::{emit_cancelled, emit_llm_failure, finish_text_turn, AgentRunner};
use crate::tool_loop::{run_tool_calls, ToolContext, ToolRunOutcome};

const MAX_LENGTH_CONTINUATIONS: usize = 2;
const MAX_EMPTY_RETRIES: usize = 1;

/// Mutable state carried across agent-loop steps.
pub struct RunLoopState {
    pub history: Vec<ChatMessage>,
    pub loop_guard: ToolLoopGuard,
    pub last_prompt_tokens: Option<u64>,
    pub effective_window_tokens: Option<u64>,
    pub length_continuations: usize,
    pub empty_retries: usize,
}

impl RunLoopState {
    pub fn new(workspace_roots: &[PathBuf], params: &AgentRunParams) -> Self {
        let initial_window = params
            .config
            .context_window_tokens
            .or(params.context_window_tokens)
            .or_else(|| Some(resolve_context_window(&params.config.model, None, None).tokens));
        let unbound = crate::sandbox::is_unbound_workspace(&workspace_roots[0]);
        Self {
            history: build_initial_history(workspace_roots, params),
            loop_guard: ToolLoopGuard::with_unbound(unbound),
            last_prompt_tokens: None,
            effective_window_tokens: initial_window,
            length_continuations: 0,
            empty_retries: 0,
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
        let Some(response) = self
            .call_llm_with_overflow_retry(runner, &params.config, tools, cancel, emit)
            .await
        else {
            return false;
        };
        if response.prompt_tokens > 0 {
            self.last_prompt_tokens = Some(response.prompt_tokens as u64);
        }
        emit(AgentEventKind::Usage {
            prompt_tokens: response.prompt_tokens,
            completion_tokens: response.completion_tokens,
        });
        if response.finish_reason.as_deref() == Some("length") {
            return self.handle_length_truncation(&response, cancel, emit);
        }
        self.length_continuations = 0;
        if response.tool_calls.is_empty() || tools.is_empty() {
            if response.content.trim().is_empty() {
                return self.handle_empty_response(&response, cancel, emit);
            }
            self.empty_retries = 0;
            if !tools.is_empty()
                && !cancel.is_cancelled()
                && self.absorb_pending_steers(runner, &params.request_id, &response)
            {
                return true;
            }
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
        self.empty_retries = 0;
        if let Some(reason) = self.loop_guard.observe_step(&response.tool_calls) {
            emit(AgentEventKind::Error { message: reason });
            emit(AgentEventKind::Done);
            return false;
        }
        self.push_assistant_tool_calls(&response);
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

    fn handle_empty_response<F: FnMut(AgentEventKind)>(
        &mut self,
        response: &tnexus_llm::LlmToolResponse,
        cancel: &CancellationToken,
        emit: &mut F,
    ) -> bool {
        if response.reasoning_content.trim().is_empty()
            && self.empty_retries < MAX_EMPTY_RETRIES
            && !cancel.is_cancelled()
        {
            self.empty_retries += 1;
            tracing::warn!(
                "agent received empty LLM response (retry {}/{MAX_EMPTY_RETRIES})",
                self.empty_retries
            );
            emit(AgentEventKind::Status {
                phase: "模型返回空响应，正在自动重试…".to_string(),
            });
            return true;
        }
        tracing::warn!(
            "agent terminating on empty LLM content (had_reasoning={}, retries={})",
            !response.reasoning_content.trim().is_empty(),
            self.empty_retries
        );
        let message = if !response.reasoning_content.trim().is_empty() {
            "模型在思考后意外中止，未输出最终回复，可点击重试。"
        } else {
            "模型返回空响应并提前结束，可点击继续或重试。"
        };
        emit(AgentEventKind::Error {
            message: message.to_string(),
        });
        emit(AgentEventKind::Done);
        false
    }

    fn handle_length_truncation<F: FnMut(AgentEventKind)>(
        &mut self,
        response: &tnexus_llm::LlmToolResponse,
        cancel: &CancellationToken,
        emit: &mut F,
    ) -> bool {
        if self.length_continuations < MAX_LENGTH_CONTINUATIONS && !cancel.is_cancelled() {
            self.length_continuations += 1;
            self.push_length_continuation(response);
            return true;
        }
        emit(AgentEventKind::Error {
            message: "模型输出达到长度上限被截断，未完整结束，可点击继续或重试。".to_string(),
        });
        emit(AgentEventKind::Done);
        false
    }

    fn push_length_continuation(&mut self, response: &tnexus_llm::LlmToolResponse) {
        let nudge = if response.tool_calls.is_empty() {
            "Your previous response was cut off at the output token limit. Continue seamlessly from where you stopped without repeating."
        } else {
            "Your previous tool call was cut off at the output token limit before completing. Retry with smaller `edit_file` / `multi_edit` steps instead of one oversized call."
        };
        if !response.content.trim().is_empty() {
            self.history.push(ChatMessage {
                role: ChatRole::Assistant,
                content: response.content.clone(),
                tool_call_id: None,
                tool_calls: None,
                images: None,
                reasoning_content: None,
            });
        }
        self.history.push(ChatMessage {
            role: ChatRole::User,
            content: nudge.to_string(),
            tool_call_id: None,
            tool_calls: None,
            images: None,
            reasoning_content: None,
        });
    }

    fn push_assistant_tool_calls(&mut self, response: &tnexus_llm::LlmToolResponse) {
        self.history.push(ChatMessage {
            role: ChatRole::Assistant,
            content: response.content.clone(),
            tool_call_id: None,
            tool_calls: Some(response.tool_calls.clone()),
            images: None,
            reasoning_content: Some(response.reasoning_content.clone())
                .filter(|text| !text.is_empty()),
        });
    }

    fn absorb_pending_steers(
        &mut self,
        runner: &AgentRunner,
        request_id: &str,
        response: &tnexus_llm::LlmToolResponse,
    ) -> bool {
        let pending = runner.steers().drain(request_id);
        if pending.is_empty() {
            return false;
        }
        self.history.push(ChatMessage {
            role: ChatRole::Assistant,
            content: response.content.clone(),
            tool_call_id: None,
            tool_calls: None,
            images: None,
            reasoning_content: Some(response.reasoning_content.clone())
                .filter(|text| !text.is_empty()),
        });
        for msg in pending {
            self.history.push(ChatMessage {
                role: ChatRole::User,
                content: format!("[Follow-up while running]\n{msg}"),
                tool_call_id: None,
                tool_calls: None,
                images: None,
                reasoning_content: None,
            });
        }
        true
    }

    async fn call_llm_with_overflow_retry<F>(
        &mut self,
        runner: &AgentRunner,
        base_config: &LlmConfig,
        tools: &[Value],
        cancel: &CancellationToken,
        emit: &mut F,
    ) -> Option<tnexus_llm::LlmToolResponse>
    where
        F: FnMut(AgentEventKind) + Send,
    {
        let mut step_config = self.config_for_step(base_config);
        let budgeted = budget_history(
            runner.llm(),
            &step_config,
            &mut self.history,
            self.last_prompt_tokens,
            cancel,
            emit,
        )
        .await;
        match runner
            .stream_step(&step_config, &budgeted, tools, cancel, emit)
            .await
        {
            Ok(resp) => Some(resp),
            Err(err) => {
                let Some(learned) = self.next_overflow_window(&err, cancel) else {
                    emit_llm_failure(cancel, emit, err);
                    return None;
                };
                self.effective_window_tokens = Some(learned);
                step_config.context_window_tokens = Some(learned);
                emit(AgentEventKind::Status {
                    phase: format!(
                        "检测到上下文超限，已按 {}k 窗口自动压缩并重试…",
                        learned / 1000
                    ),
                });
                let compacted = budget_history(
                    runner.llm(),
                    &step_config,
                    &mut self.history,
                    Some(learned),
                    cancel,
                    emit,
                )
                .await;
                match runner
                    .stream_step(&step_config, &compacted, tools, cancel, emit)
                    .await
                {
                    Ok(resp) => Some(resp),
                    Err(retry_err) => {
                        emit_llm_failure(cancel, emit, retry_err);
                        None
                    }
                }
            }
        }
    }

    fn config_for_step(&self, base: &LlmConfig) -> LlmConfig {
        let mut cfg = base.clone();
        if self.effective_window_tokens.is_some() {
            cfg.context_window_tokens = self.effective_window_tokens;
        }
        cfg
    }

    fn next_overflow_window(&self, err: &anyhow::Error, cancel: &CancellationToken) -> Option<u64> {
        if cancel.is_cancelled() {
            return None;
        }
        let msg = format!("{err:#}");
        if !is_context_overflow_error(&msg) {
            return None;
        }
        let current = self.effective_window_tokens.unwrap_or(128_000);
        let target = parse_context_limit_from_error(&msg)
            .filter(|&limit| limit < current)
            .unwrap_or_else(|| (current / 2).max(8_000));
        (target < current).then_some(target)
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
