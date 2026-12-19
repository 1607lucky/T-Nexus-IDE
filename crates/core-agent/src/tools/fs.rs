use std::fs;
use std::path::PathBuf;

use anyhow::{Context, Result};
use serde_json::Value;

use tnexus_checkpoint::CheckpointManager;
use tnexus_edit::{apply_search_replace, SearchReplaceBlock};
use tnexus_protocol::AgentEventKind;

use crate::sandbox::resolve_multi_root;

pub fn read_file(roots: &[PathBuf], args: &Value) -> Result<String> {
    let rel = args
        .get("path")
        .and_then(|v| v.as_str())
        .context("Missing `path` argument")?;
    let (_root, target, _inner) = resolve_multi_root(roots, rel)?;
    let content = fs::read_to_string(&target).with_context(|| format!("Failed to read {rel}"))?;
    let lines: Vec<&str> = content.lines().collect();

    let start = args
        .get("start_line")
        .and_then(|v| v.as_u64())
        .unwrap_or(1)
        .max(1) as usize;
    let end = args
        .get("end_line")
        .and_then(|v| v.as_u64())
        .map(|e| e as usize)
        .unwrap_or(lines.len())
        .min(lines.len());

    if start > lines.len() {
        return Ok(format!("File {rel} has only {} lines.", lines.len()));
    }

    let numbered: Vec<String> = lines[(start - 1)..end]
        .iter()
        .enumerate()
        .map(|(i, line)| format!("{}: {}", start + i, line))
        .collect();
    Ok(numbered.join("\n"))
}

pub fn edit_file<F>(
    roots: &[PathBuf],
    session_id: &str,
    args: &Value,
    emit: &mut F,
) -> Result<String>
where
    F: FnMut(AgentEventKind),
{
    let rel = args
        .get("path")
        .and_then(|v| v.as_str())
        .context("Missing `path` argument")?;
    let search = args
        .get("search")
        .and_then(|v| v.as_str())
        .context("Missing `search` argument")?;
    let replace = args
        .get("replace")
        .and_then(|v| v.as_str())
        .context("Missing `replace` argument")?;

    let (workspace_root, target, inner) = resolve_multi_root(roots, rel)?;
    let original = fs::read_to_string(&target).with_context(|| format!("Failed to read {rel}"))?;

    let applied = apply_search_replace(
        &original,
        &[SearchReplaceBlock {
            search: search.to_string(),
            replace: replace.to_string(),
        }],
    )?;

    let cp = CheckpointManager::create_snapshot(
        workspace_root,
        session_id,
        &format!("Edit {rel}"),
        &[inner],
    )?;
    emit(AgentEventKind::CheckpointCreated {
        checkpoint_id: cp.id.clone(),
        summary: cp.summary,
        file_path: Some(rel.to_string()),
    });

    fs::write(&target, &applied.content)?;
    Ok(format!(
        "Edited {rel} (strategy: {}, checkpoint: {})\n{}",
        applied.match_strategy, cp.id, applied.diff_summary
    ))
}

pub fn write_file<F>(
    roots: &[PathBuf],
    session_id: &str,
    args: &Value,
    emit: &mut F,
) -> Result<String>
where
    F: FnMut(AgentEventKind),
{
    let rel = args
        .get("path")
        .and_then(|v| v.as_str())
        .context("Missing `path` argument")?;
    let content = args
        .get("content")
        .and_then(|v| v.as_str())
        .context("Missing `content` argument")?;

    let (workspace_root, target, inner) = resolve_multi_root(roots, rel)?;
    let cp = CheckpointManager::create_snapshot(
        workspace_root,
        session_id,
        &format!("Write {rel}"),
        &[inner],
    )?;
    emit(AgentEventKind::CheckpointCreated {
        checkpoint_id: cp.id.clone(),
        summary: cp.summary,
        file_path: Some(rel.to_string()),
    });

    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::write(&target, content)?;
    Ok(format!(
        "Wrote {rel} ({} bytes, checkpoint: {})",
        content.len(),
        cp.id
    ))
}
