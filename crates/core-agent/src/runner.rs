use std::path::{Path, PathBuf};
use std::sync::Arc;

use serde_json::{json, Value};

use tnexus_index::CodebaseIndex;
use tnexus_llm::LlmClient;
use tnexus_protocol::{AgentEventKind, AgentRunParams, ChatMessage, ChatRole};

use crate::prompts::AGENT_SYSTEM_PROMPT;
use crate::tools::{execute_tool, tool_definitions};

pub struct AgentRunner {
    llm: Arc<LlmClient>,
}

impl AgentRunner {
    pub fn new(llm: Arc<LlmClient>) -> Self {
        Self { llm }
    }

    pub async fn run<F>(&self, params: AgentRunParams, mut emit: F)
    where
        F: FnMut(AgentEventKind) + Send,
    {
        let workspace_root = PathBuf::from(&params.workspace_root);
        if !workspace_root.exists() {
            emit(AgentEventKind::Error {
                message: format!("Workspace path does not exist: {}", params.workspace_root),
            });
            emit(AgentEventKind::Done);
            return;
        }

        if params.config.model == "mock" || params.config.base_url.trim().is_empty() {
            run_mock_agent(&workspace_root, &params, &mut emit).await;
            return;
        }

        let tools = tool_definitions();
        let mut history = Vec::with_capacity(params.messages.len() + 1);
        history.push(ChatMessage {
            role: ChatRole::System,
            content: AGENT_SYSTEM_PROMPT.to_string(),
            tool_call_id: None,
            tool_calls: None,
        });
        history.extend(params.messages.clone());

        let max_steps = params.max_steps.clamp(1, 30);

        for _step in 0..max_steps {
            let response = match self
                .llm
                .chat_with_tools(&params.config, &history, &tools)
                .await
            {
                Ok(resp) => resp,
                Err(err) => {
                    emit(AgentEventKind::Error {
                        message: format!("LLM call failed: {err:#}"),
                    });
                    emit(AgentEventKind::Done);
                    return;
                }
            };

            if !response.content.is_empty() {
                emit(AgentEventKind::TextDelta {
                    delta: response.content.clone(),
                });
            }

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

            run_tool_calls(
                &workspace_root,
                &params.session_id,
                response.tool_calls,
                &mut history,
                &mut emit,
            )
            .await;
        }

        emit(AgentEventKind::Error {
            message: format!("Agent reached max step limit ({max_steps})"),
        });
        emit(AgentEventKind::Done);
    }
}

async fn run_tool_calls<F>(
    workspace_root: &Path,
    session_id: &str,
    tool_calls: Vec<tnexus_protocol::ToolCall>,
    history: &mut Vec<ChatMessage>,
    emit: &mut F,
) where
    F: FnMut(AgentEventKind),
{
    for tc in tool_calls {
        let tool_name = tc.function.name.clone();
        let raw_args = tc.function.arguments.clone();

        emit(AgentEventKind::ToolCall {
            tool_name: tool_name.clone(),
            arguments: raw_args.clone(),
        });

        let parsed_args: Value = serde_json::from_str(&raw_args).unwrap_or(json!({}));
        let exec_result =
            execute_tool(workspace_root, session_id, &tool_name, &parsed_args, emit).await;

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
}

async fn run_mock_agent<F>(workspace_root: &Path, params: &AgentRunParams, emit: &mut F)
where
    F: FnMut(AgentEventKind),
{
    let query = params
        .messages
        .last()
        .map(|m| m.content.clone())
        .unwrap_or_else(|| "main".to_string());
    let args = json!({ "query": query, "top_k": 4 }).to_string();

    emit(AgentEventKind::ToolCall {
        tool_name: "search_codebase".to_string(),
        arguments: args,
    });

    let root_clone = workspace_root.to_path_buf();
    let q_clone = query.clone();
    let search_res =
        tokio::task::spawn_blocking(move || CodebaseIndex::search(&root_clone, &q_clone, 4)).await;

    let summary = match search_res {
        Ok(Ok(hits)) if !hits.is_empty() => hits
            .iter()
            .map(|h| {
                format!(
                    "- {} (L{}-L{}, score {:.2})",
                    h.chunk.file_path, h.chunk.start_line, h.chunk.end_line, h.score
                )
            })
            .collect::<Vec<_>>()
            .join("\n"),
        Ok(Ok(_)) => "No matching chunks found.".to_string(),
        Ok(Err(e)) => format!("Search error: {e}"),
        Err(e) => format!("Worker error: {e}"),
    };

    emit(AgentEventKind::ToolResult {
        tool_name: "search_codebase".to_string(),
        success: true,
        output: summary.clone(),
    });
    emit(AgentEventKind::TextDelta {
        delta: format!(
            "[T-Nexus IDE Agent Mock Mode]\nI ran `search_codebase` for \"{}\":\n{}\n\nConfigure `tnexus.llm.*` in Settings to enable full multi-step autonomous editing.",
            query, summary
        ),
    });
    emit(AgentEventKind::Done);
}
