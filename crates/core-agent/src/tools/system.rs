use std::path::{Path, PathBuf};

use anyhow::{Context, Result};
use serde_json::Value;

use tnexus_index::{rerank_with_embeddings, CodebaseIndex};
use tnexus_llm::LlmClient;
use tnexus_protocol::{AgentEventKind, LlmConfig};
use tnexus_pty::run_workspace_command_streaming;
use tokio_util::sync::CancellationToken;

use crate::sandbox::root_folder_name;

pub async fn search_codebase(roots: &[PathBuf], args: &Value) -> Result<String> {
    search_codebase_semantic(roots, args, None, None).await
}

pub async fn search_codebase_semantic(
    roots: &[PathBuf],
    args: &Value,
    llm: Option<&LlmClient>,
    config: Option<&LlmConfig>,
) -> Result<String> {
    let query = args
        .get("query")
        .and_then(|v| v.as_str())
        .context("Missing `query` argument")?
        .to_string();
    let top_k = args
        .get("top_k")
        .and_then(|v| v.as_u64())
        .unwrap_or(6)
        .clamp(1, 30) as usize;
    let use_api_embed = config
        .and_then(|c| c.embedding_model.as_deref())
        .map(|m| !m.trim().is_empty())
        .unwrap_or(false);
    let fetch_k = if use_api_embed { top_k * 3 } else { top_k };

    let owned_roots = roots.to_vec();
    let q_clone = query.clone();
    let (mut hits, indexed_any) = tokio::task::spawn_blocking(move || -> Result<(Vec<_>, bool)> {
        let multi = owned_roots.len() > 1;
        let mut all_hits = Vec::new();
        let mut any_indexed = false;
        for root in &owned_roots {
            if CodebaseIndex::status(root).is_some() {
                any_indexed = true;
            }
            if let Ok(mut part) = CodebaseIndex::search(root, &q_clone, fetch_k) {
                if multi {
                    let prefix = root_folder_name(root);
                    for hit in &mut part {
                        hit.chunk.file_path = format!("{prefix}/{}", hit.chunk.file_path);
                    }
                }
                all_hits.extend(part);
            }
        }
        all_hits.sort_by(|a, b| b.score.total_cmp(&a.score));
        all_hits.truncate(fetch_k);
        Ok((all_hits, any_indexed))
    })
    .await??;

    if use_api_embed && hits.len() > 1 {
        if let (Some(client), Some(cfg)) = (llm, config) {
            let mut texts = Vec::with_capacity(hits.len() + 1);
            texts.push(query);
            for h in &hits {
                let snippet: String = h.chunk.content.chars().take(600).collect();
                texts.push(format!("{} {}", h.chunk.file_path, snippet));
            }
            if let Ok(vecs) = client.embed_texts(cfg, &texts).await {
                if vecs.len() == texts.len() {
                    hits = rerank_with_embeddings(&vecs[0], &vecs[1..], hits, top_k);
                }
            }
        }
    }
    hits.truncate(top_k);

    if hits.is_empty() {
        return Ok(if indexed_any {
            "No matching code chunks found.".to_string()
        } else {
            "Codebase index is not built yet for this workspace; use grep_search or glob_file_search instead."
                .to_string()
        });
    }
    Ok(CodebaseIndex::format_context_prompt(&hits))
}

pub async fn run_command<F>(
    workspace_root: &Path,
    tool_call_id: &str,
    args: &Value,
    cancel: CancellationToken,
    emit: &mut F,
) -> Result<String>
where
    F: FnMut(AgentEventKind),
{
    let command = args
        .get("command")
        .and_then(|v| v.as_str())
        .context("Missing `command` argument")?;
    let stdin_input = args.get("stdin_input").and_then(|v| v.as_str());
    let timeout = args
        .get("timeout_secs")
        .and_then(|v| v.as_u64())
        .unwrap_or(120)
        .clamp(1, 600);
    let call_id = tool_call_id.to_string();
    let res = run_workspace_command_streaming(
        workspace_root,
        command,
        stdin_input,
        timeout,
        cancel,
        |delta| {
            emit(AgentEventKind::ToolOutputDelta {
                tool_call_id: call_id.clone(),
                delta,
            });
        },
    )
    .await?;
    let ports_note = if res.detected_ports.is_empty() {
        String::new()
    } else {
        format!(
            " | listening_ports: {}",
            res.detected_ports
                .iter()
                .map(u16::to_string)
                .collect::<Vec<_>>()
                .join(", ")
        )
    };
    Ok(format!(
        "Exit code: {} (timed_out: {}, cancelled: {}{})\n{}",
        res.exit_code, res.timed_out, res.cancelled, ports_note, res.output
    ))
}
