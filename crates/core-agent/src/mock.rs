use std::path::Path;

use serde_json::json;
use tokio_util::sync::CancellationToken;

use tnexus_index::CodebaseIndex;
use tnexus_protocol::{AgentEventKind, AgentRunParams};

pub async fn run_mock_agent<F>(
    workspace_root: &Path,
    params: &AgentRunParams,
    cancel: &CancellationToken,
    emit: &mut F,
) where
    F: FnMut(AgentEventKind),
{
    let query = params
        .messages
        .last()
        .map(|m| m.content.clone())
        .unwrap_or_else(|| "main".to_string());
    let args = json!({ "query": query, "top_k": 4 }).to_string();

    emit(AgentEventKind::ToolCall {
        tool_call_id: "mock-1".to_string(),
        tool_name: "search_codebase".to_string(),
        arguments: args,
    });

    let root_clone = workspace_root.to_path_buf();
    let q_clone = query.clone();
    let search_handle =
        tokio::task::spawn_blocking(move || CodebaseIndex::search(&root_clone, &q_clone, 4));

    let search_res = tokio::select! {
        _ = cancel.cancelled() => {
            emit(AgentEventKind::Error {
                message: "Cancelled".to_string(),
            });
            emit(AgentEventKind::Done);
            return;
        }
        res = search_handle => res,
    };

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
        tool_call_id: "mock-1".to_string(),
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
