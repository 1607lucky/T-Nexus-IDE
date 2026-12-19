use std::path::PathBuf;

use anyhow::{bail, Result};
use serde_json::{json, Value};
use tokio_util::sync::CancellationToken;

use tnexus_llm::LlmClient;
use tnexus_protocol::{ChatMessage, ChatRole, LlmConfig};

use crate::tools::{explore, fs, read_only_tool_definitions, system};

const MAX_SUBAGENT_STEPS: usize = 5;
const SUBAGENT_PROMPT: &str = "\
You are a read-only Research Subagent spawned by T-Nexus IDE's main Agent.
Investigate the delegated task thoroughly using `search_codebase`, `list_dir`, `grep_search`, and `read_file`.
Return a concise, factual report with exact file paths and line numbers. Do NOT edit files.";

/// Runs an isolated read-only subagent loop to keep intermediate exploration out of the main context.
pub async fn run_research_subagent(
    llm: &LlmClient,
    config: &LlmConfig,
    roots: &[PathBuf],
    args: &Value,
    cancel: &CancellationToken,
) -> Result<String> {
    let task = args
        .get("task")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();
    if task.is_empty() {
        bail!("Missing required `task` parameter for delegate_subagent");
    }

    let tools = read_only_tool_definitions();
    let mut history = vec![
        ChatMessage {
            role: ChatRole::System,
            content: SUBAGENT_PROMPT.to_string(),
            tool_call_id: None,
            tool_calls: None,
            images: None,
        },
        ChatMessage {
            role: ChatRole::User,
            content: task.to_string(),
            tool_call_id: None,
            tool_calls: None,
            images: None,
        },
    ];

    for _ in 0..MAX_SUBAGENT_STEPS {
        if cancel.is_cancelled() {
            bail!("Cancelled");
        }
        let resp = llm
            .chat_with_tools_cancellable(config, &history, &tools, cancel.clone())
            .await?;
        if resp.tool_calls.is_empty() {
            return Ok(if resp.content.trim().is_empty() {
                "Subagent finished with no findings.".to_string()
            } else {
                resp.content
            });
        }
        history.push(ChatMessage {
            role: ChatRole::Assistant,
            content: resp.content,
            tool_call_id: None,
            tool_calls: Some(resp.tool_calls.clone()),
            images: None,
        });
        for tc in resp.tool_calls {
            let parsed: Value = serde_json::from_str(&tc.function.arguments).unwrap_or(json!({}));
            let out = match tc.function.name.as_str() {
                "search_codebase" => system::search_codebase(roots, &parsed).await,
                "list_dir" => explore::list_dir(roots, &parsed),
                "grep_search" => explore::grep_search(roots, &parsed).await,
                "read_file" => fs::read_file(roots, &parsed),
                other => Err(anyhow::anyhow!("Tool `{other}` not allowed in subagent")),
            }
            .unwrap_or_else(|e| format!("Tool error: {e:#}"));
            history.push(ChatMessage {
                role: ChatRole::Tool,
                content: out,
                tool_call_id: Some(tc.id),
                tool_calls: None,
                images: None,
            });
        }
    }

    Ok("Subagent reached step limit; partial exploration complete.".to_string())
}
