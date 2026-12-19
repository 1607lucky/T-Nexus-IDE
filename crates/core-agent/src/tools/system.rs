use std::path::{Path, PathBuf};

use anyhow::{Context, Result};
use serde_json::Value;

use tnexus_index::CodebaseIndex;
use tnexus_pty::run_workspace_command_cancellable;
use tokio_util::sync::CancellationToken;

use crate::sandbox::root_folder_name;

pub async fn search_codebase(roots: &[PathBuf], args: &Value) -> Result<String> {
    let query = args
        .get("query")
        .and_then(|v| v.as_str())
        .context("Missing `query` argument")?
        .to_string();
    let top_k = args.get("top_k").and_then(|v| v.as_u64()).unwrap_or(6) as usize;

    let owned_roots = roots.to_vec();
    let hits = tokio::task::spawn_blocking(move || -> Result<Vec<_>> {
        let multi = owned_roots.len() > 1;
        let mut all_hits = Vec::new();
        for root in &owned_roots {
            if let Ok(mut part) = CodebaseIndex::search(root, &query, top_k) {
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
        all_hits.truncate(top_k);
        Ok(all_hits)
    })
    .await??;

    if hits.is_empty() {
        return Ok("No matching code chunks found.".to_string());
    }
    Ok(CodebaseIndex::format_context_prompt(&hits))
}

pub async fn run_command(
    workspace_root: &Path,
    args: &Value,
    cancel: CancellationToken,
) -> Result<String> {
    let command = args
        .get("command")
        .and_then(|v| v.as_str())
        .context("Missing `command` argument")?;
    let timeout = args
        .get("timeout_secs")
        .and_then(|v| v.as_u64())
        .unwrap_or(60);
    let res = run_workspace_command_cancellable(workspace_root, command, timeout, cancel).await?;
    Ok(format!(
        "Exit code: {} (timed_out: {}, cancelled: {})\n{}",
        res.exit_code, res.timed_out, res.cancelled, res.output
    ))
}
