use std::path::PathBuf;
use std::sync::Arc;

use serde_json::Value;
use tokio_util::sync::CancellationToken;

use tnexus_llm::LlmClient;
use tnexus_protocol::{AgentEventKind, AgentRunParams, ChatMessage, ChatRole};

use crate::approval::ApprovalRegistry;
use crate::context_budget::prepare_budgeted_history;
use crate::diagnostics::DiagnosticsRegistry;
use crate::history::{build_initial_history, inject_steers, resolve_workspace_roots};
use crate::hooks::run_hooks;
use crate::host_bridge::HostRegistry;
use crate::loop_guard::ToolLoopGuard;
use crate::mcp::McpToolManager;
use crate::mock::run_mock_agent;
use crate::questions::QuestionRegistry;
use crate::steer::SteerRegistry;
use crate::todos::TodoStore;
use crate::tool_loop::{run_tool_calls, ToolContext, ToolRunOutcome};
use crate::tools::{read_only_tool_definitions, tool_definitions};

pub struct AgentRunner {
    llm: Arc<LlmClient>,
    approvals: Arc<ApprovalRegistry>,
    diagnostics: Arc<DiagnosticsRegistry>,
    steers: Arc<SteerRegistry>,
    questions: Arc<QuestionRegistry>,
    todos: Arc<TodoStore>,
    hosts: Arc<HostRegistry>,
}

impl AgentRunner {
    pub fn new(llm: Arc<LlmClient>) -> Self {
        Self::with_registries(
            llm,
            Arc::new(ApprovalRegistry::new()),
            Arc::new(DiagnosticsRegistry::new()),
            Arc::new(SteerRegistry::new()),
            Arc::new(QuestionRegistry::new()),
        )
    }

    pub fn with_approvals(llm: Arc<LlmClient>, approvals: Arc<ApprovalRegistry>) -> Self {
        Self::with_registries(
            llm,
            approvals,
            Arc::new(DiagnosticsRegistry::new()),
            Arc::new(SteerRegistry::new()),
            Arc::new(QuestionRegistry::new()),
        )
    }

    pub fn with_registries(
        llm: Arc<LlmClient>,
        approvals: Arc<ApprovalRegistry>,
        diagnostics: Arc<DiagnosticsRegistry>,
        steers: Arc<SteerRegistry>,
        questions: Arc<QuestionRegistry>,
    ) -> Self {
        Self {
            llm,
            approvals,
            diagnostics,
            steers,
            questions,
            todos: Arc::new(TodoStore::new()),
            hosts: Arc::new(HostRegistry::new()),
        }
    }

    pub fn hosts(&self) -> Arc<HostRegistry> {
        Arc::clone(&self.hosts)
    }

    pub fn steers(&self) -> Arc<SteerRegistry> {
        Arc::clone(&self.steers)
    }

    pub fn questions(&self) -> Arc<QuestionRegistry> {
        Arc::clone(&self.questions)
    }

    pub async fn run<F>(&self, params: AgentRunParams, emit: F)
    where
        F: FnMut(AgentEventKind) + Send,
    {
        self.run_cancellable(params, CancellationToken::new(), emit)
            .await;
    }

    pub async fn run_cancellable<F>(
        &self,
        params: AgentRunParams,
        cancel: CancellationToken,
        mut emit: F,
    ) where
        F: FnMut(AgentEventKind) + Send,
    {
        if cancel.is_cancelled() {
            emit_cancelled(&mut emit);
            return;
        }
        let workspace_roots = resolve_workspace_roots(&params);
        let workspace_root = workspace_roots[0].clone();
        if !workspace_root.exists() {
            emit(AgentEventKind::Error {
                message: format!("Workspace path does not exist: {}", params.workspace_root),
            });
            emit(AgentEventKind::Done);
            return;
        }
        run_hooks(
            &workspace_root,
            "session_start",
            &params.session_id,
            &cancel,
        )
        .await;
        if params.config.model == "mock" || params.config.base_url.trim().is_empty() {
            run_mock_agent(&workspace_root, &params, &cancel, &mut emit).await;
            return;
        }
        self.run_loop(params, workspace_roots, cancel, &mut emit)
            .await;
    }

    async fn run_loop<F>(
        &self,
        params: AgentRunParams,
        workspace_roots: Vec<PathBuf>,
        cancel: CancellationToken,
        emit: &mut F,
    ) where
        F: FnMut(AgentEventKind) + Send,
    {
        let read_only = params.plan_only || params.ask_only;
        let (mut mcp, mut tools) = prepare_tools(&workspace_roots[0], read_only, &cancel).await;
        let mut history = build_initial_history(&workspace_roots, &params);
        let mut loop_guard = ToolLoopGuard::new();
        let max_steps = params.max_steps.clamp(1, 2000);

        for _step in 0..max_steps {
            if cancel.is_cancelled() {
                emit_cancelled(emit);
                return;
            }
            inject_steers(&self.steers, &params.request_id, &mut history);
            let budgeted =
                prepare_budgeted_history(&self.llm, &params.config, &mut history, &cancel).await;
            let response = match self
                .stream_step(&params.config, &budgeted, &tools, &cancel, emit)
                .await
            {
                Ok(resp) => resp,
                Err(err) => {
                    emit_llm_failure(&cancel, emit, err);
                    return;
                }
            };
            emit(AgentEventKind::Usage {
                prompt_tokens: response.prompt_tokens,
                completion_tokens: response.completion_tokens,
            });
            if response.tool_calls.is_empty() || tools.is_empty() {
                finish_text_turn(
                    self,
                    &params,
                    &workspace_roots,
                    &cancel,
                    emit,
                    &response.content,
                )
                .await;
                return;
            }
            if let Some(reason) = loop_guard.observe_step(&response.tool_calls) {
                emit(AgentEventKind::Error { message: reason });
                emit(AgentEventKind::Done);
                return;
            }
            history.push(ChatMessage {
                role: ChatRole::Assistant,
                content: response.content,
                tool_call_id: None,
                tool_calls: Some(response.tool_calls.clone()),
                images: None,
                reasoning_content: Some(response.reasoning_content.clone())
                    .filter(|text| !text.is_empty()),
            });
            let mut ctx =
                self.build_tool_context(&workspace_roots, &params, read_only, &mut mcp, &cancel);
            let outcome = run_tool_calls(
                &mut ctx,
                response.tool_calls,
                &mut history,
                &mut loop_guard,
                emit,
            )
            .await;
            if outcome == ToolRunOutcome::Cancelled {
                emit_cancelled(emit);
                return;
            }
            if outcome == ToolRunOutcome::Rejected {
                tools.clear();
            }
        }
        emit(AgentEventKind::StepLimit { max_steps });
        emit(AgentEventKind::Error {
            message: format!(
                "Agent reached max step limit ({max_steps}). Send a follow-up to continue."
            ),
        });
        emit(AgentEventKind::Done);
    }

    fn build_tool_context<'a>(
        &'a self,
        workspace_roots: &'a [PathBuf],
        params: &'a AgentRunParams,
        plan_only: bool,
        mcp: &'a mut McpToolManager,
        cancel: &'a CancellationToken,
    ) -> ToolContext<'a> {
        ToolContext {
            workspace_roots,
            session_id: &params.session_id,
            request_id: &params.request_id,
            plan_only,
            ask_only: params.ask_only,
            manual_mode: params.manual_mode,
            auto_run: params.auto_run,
            permission_mode: params.permission_mode.as_deref().unwrap_or("ask"),
            allow_commands: &params.allow_commands,
            deny_commands: &params.deny_commands,
            privacy_mode: params.privacy_mode,
            llm: &self.llm,
            config: &params.config,
            approvals: &self.approvals,
            diagnostics: &self.diagnostics,
            hosts: &self.hosts,
            questions: &self.questions,
            todos: &self.todos,
            mcp,
            cancel,
        }
    }

    async fn stream_step<F>(
        &self,
        config: &tnexus_protocol::LlmConfig,
        history: &[ChatMessage],
        tools: &[Value],
        cancel: &CancellationToken,
        emit: &mut F,
    ) -> anyhow::Result<tnexus_llm::LlmToolResponse>
    where
        F: FnMut(AgentEventKind) + Send,
    {
        let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<AgentEventKind>();
        let fut = self.llm.stream_chat_with_tools_cancellable(
            config,
            history,
            tools,
            cancel.clone(),
            move |delta| {
                let ev = match delta {
                    tnexus_llm::StreamDelta::Text(d) => AgentEventKind::TextDelta { delta: d },
                    tnexus_llm::StreamDelta::Reasoning(d) => {
                        AgentEventKind::ReasoningDelta { delta: d }
                    }
                };
                let _ = tx.send(ev);
            },
        );
        tokio::pin!(fut);
        loop {
            tokio::select! {
                Some(ev) = rx.recv() => emit(ev),
                res = &mut fut => {
                    while let Ok(ev) = rx.try_recv() {
                        emit(ev);
                    }
                    return res;
                }
            }
        }
    }
}

fn emit_llm_failure<F>(cancel: &CancellationToken, emit: &mut F, err: anyhow::Error)
where
    F: FnMut(AgentEventKind),
{
    if cancel.is_cancelled() {
        emit_cancelled(emit);
        return;
    }
    emit(AgentEventKind::Error {
        message: format!("LLM call failed: {err:#}"),
    });
    emit(AgentEventKind::Done);
}

async fn finish_text_turn<F>(
    runner: &AgentRunner,
    params: &AgentRunParams,
    workspace_roots: &[PathBuf],
    cancel: &CancellationToken,
    emit: &mut F,
    content: &str,
) where
    F: FnMut(AgentEventKind) + Send,
{
    if params.plan_only && !content.trim().is_empty() {
        emit(AgentEventKind::PlanReady {
            markdown: content.to_string(),
        });
    }
    run_hooks(
        &workspace_roots[0],
        "session_end",
        &params.session_id,
        cancel,
    )
    .await;
    runner.steers.clear(&params.request_id);
    emit(AgentEventKind::Done);
}

async fn prepare_tools(
    workspace_root: &std::path::Path,
    read_only: bool,
    cancel: &CancellationToken,
) -> (McpToolManager, Vec<Value>) {
    if read_only {
        return (McpToolManager::default(), read_only_tool_definitions());
    }
    let mcp = McpToolManager::connect_workspace(workspace_root, cancel).await;
    let mut tools = tool_definitions();
    tools.extend(mcp.tool_definitions());
    (mcp, tools)
}

fn emit_cancelled<F: FnMut(AgentEventKind)>(emit: &mut F) {
    emit(AgentEventKind::Error {
        message: "Cancelled".to_string(),
    });
    emit(AgentEventKind::Done);
}
