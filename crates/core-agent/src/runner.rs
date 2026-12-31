use std::path::PathBuf;
use std::sync::Arc;

use serde_json::Value;
use tokio_util::sync::CancellationToken;

use tnexus_llm::LlmClient;
use tnexus_protocol::{AgentEventKind, AgentRunParams, ChatMessage};

use crate::approval::ApprovalRegistry;
use crate::diagnostics::DiagnosticsRegistry;
use crate::history::resolve_workspace_roots;
use crate::hooks::run_hooks;
use crate::host_bridge::HostRegistry;
use crate::mcp::McpToolManager;
use crate::mock::run_mock_agent;
use crate::questions::QuestionRegistry;
use crate::runner_state::RunLoopState;
use crate::steer::SteerRegistry;
use crate::todos::TodoStore;
use crate::tool_loop::ToolContext;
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

    pub(crate) fn llm(&self) -> &LlmClient {
        &self.llm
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
        let mut state = RunLoopState::new(&workspace_roots, &params);
        let max_steps = params.max_steps.clamp(1, 2000);

        for _step in 0..max_steps {
            if cancel.is_cancelled() {
                emit_cancelled(emit);
                return;
            }
            let mut ctx =
                self.build_tool_context(&workspace_roots, &params, read_only, &mut mcp, &cancel);
            if !state
                .step(self, &params, &workspace_roots, &mut ctx, &mut tools, emit)
                .await
            {
                return;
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

    pub(crate) async fn stream_step<F>(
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
        let mut heartbeat = tokio::time::interval(std::time::Duration::from_secs(45));
        heartbeat.tick().await;
        loop {
            tokio::select! {
                Some(ev) = rx.recv() => {
                    heartbeat.reset();
                    emit(ev);
                }
                _ = heartbeat.tick() => {
                    emit(AgentEventKind::Status {
                        phase: "等待模型响应…".to_string(),
                    });
                }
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

pub(crate) fn emit_llm_failure<F>(cancel: &CancellationToken, emit: &mut F, err: anyhow::Error)
where
    F: FnMut(AgentEventKind),
{
    if cancel.is_cancelled() {
        emit_cancelled(emit);
        return;
    }
    tracing::warn!("agent LLM step failed: {err:#}");
    emit(AgentEventKind::Error {
        message: format!("LLM call failed: {err:#}"),
    });
    emit(AgentEventKind::Done);
}

pub(crate) async fn finish_text_turn<F>(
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
    let unbound = crate::sandbox::is_unbound_workspace(workspace_root);
    let has_skills = !crate::skills::load_skills(workspace_root, None)
        .1
        .is_empty();
    let has_host_ui = crate::host_bridge::host_ui_enabled();
    let base_tools = if unbound {
        crate::tools::unbound_tool_definitions(read_only)
    } else if read_only {
        read_only_tool_definitions()
    } else {
        tool_definitions()
    };
    if read_only {
        let tools = filter_inactive_tools(base_tools, false, has_skills, has_host_ui);
        return (McpToolManager::default(), tools);
    }
    let mcp = McpToolManager::connect_workspace(workspace_root, cancel).await;
    let mut tools = filter_inactive_tools(
        base_tools,
        mcp.has_connected_servers(),
        has_skills,
        has_host_ui,
    );
    tools.extend(mcp.tool_definitions());
    (mcp, tools)
}

fn filter_inactive_tools(
    tools: Vec<Value>,
    has_mcp: bool,
    has_skills: bool,
    has_host_ui: bool,
) -> Vec<Value> {
    if has_mcp && has_skills && has_host_ui {
        return tools;
    }
    tools
        .into_iter()
        .filter(|def| {
            let name = def
                .get("function")
                .and_then(|f| f.get("name"))
                .and_then(Value::as_str)
                .unwrap_or("");
            let drop_mcp = !has_mcp
                && matches!(
                    name,
                    "mcp_list_resources" | "mcp_read_resource" | "mcp_list_prompts"
                );
            let drop_skill = !has_skills && name == "read_skill";
            let drop_host = !has_host_ui
                && matches!(
                    name,
                    "browser_navigate"
                        | "browser_snapshot"
                        | "browser_click"
                        | "browser_type"
                        | "read_lints"
                );
            !drop_mcp && !drop_skill && !drop_host
        })
        .collect()
}

pub(crate) fn emit_cancelled<F: FnMut(AgentEventKind)>(emit: &mut F) {
    emit(AgentEventKind::Error {
        message: "Cancelled".to_string(),
    });
    emit(AgentEventKind::Done);
}
