use std::path::{Path, PathBuf};
use std::sync::Arc;

use serde_json::Value;
use tokio_util::sync::CancellationToken;

use tnexus_llm::LlmClient;
use tnexus_protocol::{AgentEventKind, AgentRunParams, ChatMessage, ChatRole};

use crate::approval::ApprovalRegistry;
use crate::context_budget::prune_history_for_budget;
use crate::diagnostics::DiagnosticsRegistry;
use crate::mcp::McpToolManager;
use crate::mock::run_mock_agent;
use crate::prompts::{AGENT_SYSTEM_PROMPT, DEBUG_MODE_SYSTEM_PROMPT, PLAN_MODE_SYSTEM_PROMPT};
use crate::rules::{format_multi_root_note, load_workspace_rules};
use crate::tool_loop::{run_tool_calls, ToolContext};
use crate::tools::{read_only_tool_definitions, tool_definitions};

pub struct AgentRunner {
    llm: Arc<LlmClient>,
    approvals: Arc<ApprovalRegistry>,
    diagnostics: Arc<DiagnosticsRegistry>,
}

impl AgentRunner {
    pub fn new(llm: Arc<LlmClient>) -> Self {
        Self::with_registries(
            llm,
            Arc::new(ApprovalRegistry::new()),
            Arc::new(DiagnosticsRegistry::new()),
        )
    }

    pub fn with_approvals(llm: Arc<LlmClient>, approvals: Arc<ApprovalRegistry>) -> Self {
        Self::with_registries(llm, approvals, Arc::new(DiagnosticsRegistry::new()))
    }

    pub fn with_registries(
        llm: Arc<LlmClient>,
        approvals: Arc<ApprovalRegistry>,
        diagnostics: Arc<DiagnosticsRegistry>,
    ) -> Self {
        Self {
            llm,
            approvals,
            diagnostics,
        }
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

        if params.config.model == "mock" || params.config.base_url.trim().is_empty() {
            run_mock_agent(&workspace_root, &params, &cancel, &mut emit).await;
            return;
        }

        let (mut mcp, tools) = prepare_tools(&workspace_root, params.plan_only, &cancel).await;
        let mut history = build_initial_history(&workspace_roots, &params);
        let max_steps = params.max_steps.clamp(1, 30);

        for _step in 0..max_steps {
            if cancel.is_cancelled() {
                emit_cancelled(&mut emit);
                return;
            }

            let budgeted = prune_history_for_budget(&history);
            let response = match self
                .stream_step(&params.config, &budgeted, &tools, &cancel, &mut emit)
                .await
            {
                Ok(resp) => resp,
                Err(_) if cancel.is_cancelled() => {
                    emit_cancelled(&mut emit);
                    return;
                }
                Err(err) => {
                    emit(AgentEventKind::Error {
                        message: format!("LLM call failed: {err:#}"),
                    });
                    emit(AgentEventKind::Done);
                    return;
                }
            };

            if response.tool_calls.is_empty() {
                emit(AgentEventKind::Done);
                return;
            }

            history.push(ChatMessage {
                role: ChatRole::Assistant,
                content: response.content,
                tool_call_id: None,
                tool_calls: Some(response.tool_calls.clone()),
                images: None,
            });

            let mut ctx = ToolContext {
                workspace_roots: &workspace_roots,
                session_id: &params.session_id,
                plan_only: params.plan_only,
                auto_run: params.auto_run,
                llm: &self.llm,
                config: &params.config,
                approvals: &self.approvals,
                diagnostics: &self.diagnostics,
                mcp: &mut mcp,
                cancel: &cancel,
            };
            if !run_tool_calls(&mut ctx, response.tool_calls, &mut history, &mut emit).await {
                emit_cancelled(&mut emit);
                return;
            }
        }

        emit(AgentEventKind::Error {
            message: format!("Agent reached max step limit ({max_steps})"),
        });
        emit(AgentEventKind::Done);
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

async fn prepare_tools(
    workspace_root: &Path,
    plan_only: bool,
    cancel: &CancellationToken,
) -> (McpToolManager, Vec<Value>) {
    if plan_only {
        return (McpToolManager::default(), read_only_tool_definitions());
    }
    let mcp = McpToolManager::connect_workspace(workspace_root, cancel).await;
    let mut tools = tool_definitions();
    tools.extend(mcp.tool_definitions());
    (mcp, tools)
}

fn resolve_workspace_roots(params: &AgentRunParams) -> Vec<PathBuf> {
    let mut roots: Vec<PathBuf> = params
        .workspace_roots
        .iter()
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from)
        .collect();
    if roots.is_empty() {
        roots.push(PathBuf::from(&params.workspace_root));
    }
    roots
}

fn build_initial_history(roots: &[PathBuf], params: &AgentRunParams) -> Vec<ChatMessage> {
    let base = if params.plan_only {
        PLAN_MODE_SYSTEM_PROMPT
    } else if params.debug_mode {
        DEBUG_MODE_SYSTEM_PROMPT
    } else {
        AGENT_SYSTEM_PROMPT
    };
    let rules_suffix = load_workspace_rules(&roots[0]);
    let multi_note = format_multi_root_note(roots);
    let mut history = Vec::with_capacity(params.messages.len() + 1);
    history.push(ChatMessage {
        role: ChatRole::System,
        content: format!("{base}{multi_note}{rules_suffix}"),
        tool_call_id: None,
        tool_calls: None,
        images: None,
    });
    history.extend(params.messages.clone());
    history
}

fn emit_cancelled<F: FnMut(AgentEventKind)>(emit: &mut F) {
    emit(AgentEventKind::Error {
        message: "Cancelled".to_string(),
    });
    emit(AgentEventKind::Done);
}

#[cfg(test)]
mod tests {
    use super::*;
    use tnexus_protocol::LlmConfig;

    #[tokio::test]
    async fn pre_cancelled_token_emits_error_and_done() {
        let runner = AgentRunner::new(Arc::new(LlmClient::new()));
        let token = CancellationToken::new();
        token.cancel();

        let params = AgentRunParams {
            session_id: "s1".to_string(),
            request_id: "r1".to_string(),
            workspace_root: std::env::temp_dir().to_string_lossy().to_string(),
            workspace_roots: Vec::new(),
            messages: vec![ChatMessage {
                role: ChatRole::User,
                content: "hello".to_string(),
                tool_call_id: None,
                tool_calls: None,
                images: None,
            }],
            config: LlmConfig {
                base_url: String::new(),
                api_key: String::new(),
                model: "mock".to_string(),
                proxy_url: None,
                extra_headers: None,
                fallback_model: None,
                embedding_model: None,
            },
            max_steps: 4,
            plan_only: false,
            debug_mode: false,
            auto_run: true,
        };

        let mut events = Vec::new();
        runner
            .run_cancellable(params, token, |ev| events.push(ev))
            .await;

        assert_eq!(events.len(), 2);
        assert!(matches!(&events[0], AgentEventKind::Error { message } if message == "Cancelled"));
        assert!(matches!(&events[1], AgentEventKind::Done));
    }
}
