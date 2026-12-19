use std::path::{Path, PathBuf};
use std::sync::Arc;

use serde_json::{json, Value};
use tokio_util::sync::CancellationToken;

use tnexus_llm::LlmClient;
use tnexus_protocol::{AgentEventKind, AgentRunParams, ChatMessage, ChatRole};

use crate::mcp::McpToolManager;
use crate::mock::run_mock_agent;
use crate::prompts::AGENT_SYSTEM_PROMPT;
use crate::rules::load_workspace_rules;
use crate::tools::{execute_tool, tool_definitions};

pub struct AgentRunner {
    llm: Arc<LlmClient>,
}

impl AgentRunner {
    pub fn new(llm: Arc<LlmClient>) -> Self {
        Self { llm }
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

        let workspace_root = PathBuf::from(&params.workspace_root);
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

        let mut mcp = McpToolManager::connect_workspace(&workspace_root, &cancel).await;
        let mut tools = tool_definitions();
        tools.extend(mcp.tool_definitions());
        let mut history = build_initial_history(&workspace_root, &params);
        let max_steps = params.max_steps.clamp(1, 30);

        for _step in 0..max_steps {
            if cancel.is_cancelled() {
                emit_cancelled(&mut emit);
                return;
            }

            let response = match self
                .stream_step(&params.config, &history, &tools, &cancel, &mut emit)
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
            });

            let mut ctx = ToolContext {
                workspace_root: &workspace_root,
                session_id: &params.session_id,
                mcp: &mut mcp,
                cancel: &cancel,
            };
            let completed =
                run_tool_calls(&mut ctx, response.tool_calls, &mut history, &mut emit).await;
            if !completed {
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

fn build_initial_history(workspace_root: &Path, params: &AgentRunParams) -> Vec<ChatMessage> {
    let rules_suffix = load_workspace_rules(workspace_root);
    let mut history = Vec::with_capacity(params.messages.len() + 1);
    history.push(ChatMessage {
        role: ChatRole::System,
        content: format!("{AGENT_SYSTEM_PROMPT}{rules_suffix}"),
        tool_call_id: None,
        tool_calls: None,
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

struct ToolContext<'a> {
    workspace_root: &'a Path,
    session_id: &'a str,
    mcp: &'a mut McpToolManager,
    cancel: &'a CancellationToken,
}

async fn run_tool_calls<F>(
    ctx: &mut ToolContext<'_>,
    tool_calls: Vec<tnexus_protocol::ToolCall>,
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
        let exec_result = if ctx.mcp.is_mcp_tool(&tool_name) {
            ctx.mcp
                .call_tool(&tool_name, &parsed_args, ctx.cancel)
                .await
        } else {
            execute_tool(
                ctx.workspace_root,
                ctx.session_id,
                &tool_name,
                &parsed_args,
                ctx.cancel.clone(),
                emit,
            )
            .await
        };

        if ctx.cancel.is_cancelled() {
            return false;
        }

        let (success, output) = match exec_result {
            Ok(out) => (true, out),
            Err(err) => (false, format!("Tool error: {err:#}")),
        };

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
        });
    }
    true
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
            messages: vec![ChatMessage {
                role: ChatRole::User,
                content: "hello".to_string(),
                tool_call_id: None,
                tool_calls: None,
            }],
            config: LlmConfig {
                base_url: String::new(),
                api_key: String::new(),
                model: "mock".to_string(),
            },
            max_steps: 4,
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
