use std::fs;
use std::path::PathBuf;

use anyhow::{Context, Result};
use serde_json::Value;
use tnexus_checkpoint::CheckpointManager;
use tnexus_protocol::AgentEventKind;

use crate::sandbox::resolve_multi_root;

pub fn delete_file<F>(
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
        .and_then(Value::as_str)
        .context("Missing `path`")?;
    let (workspace_root, target, inner) = resolve_multi_root(roots, rel)?;
    let original = if target.is_file() {
        fs::read_to_string(&target).unwrap_or_default()
    } else {
        String::new()
    };
    let deletions = original.lines().count() as u32;
    let cp = CheckpointManager::create_snapshot(
        workspace_root,
        session_id,
        &format!("Delete {rel}"),
        &[inner],
    )?;
    emit(AgentEventKind::CheckpointCreated {
        checkpoint_id: cp.id.clone(),
        summary: cp.summary,
        file_path: Some(rel.to_string()),
        action: Some("delete".into()),
        insertions: Some(0),
        deletions: Some(deletions),
    });
    if target.is_dir() {
        fs::remove_dir_all(&target)?;
    } else {
        fs::remove_file(&target)?;
    }
    Ok(format!("Deleted {rel} (checkpoint: {})", cp.id))
}

pub fn rename_file<F>(
    roots: &[PathBuf],
    session_id: &str,
    args: &Value,
    emit: &mut F,
) -> Result<String>
where
    F: FnMut(AgentEventKind),
{
    let from = args
        .get("from")
        .and_then(Value::as_str)
        .context("Missing `from`")?;
    let to = args
        .get("to")
        .and_then(Value::as_str)
        .context("Missing `to`")?;
    let (workspace_root, src, inner_from) = resolve_multi_root(roots, from)?;
    let (_, dest, inner_to) = resolve_multi_root(roots, to)?;
    let cp = CheckpointManager::create_snapshot(
        workspace_root,
        session_id,
        &format!("Rename {from} -> {to}"),
        &[inner_from, inner_to],
    )?;
    emit(AgentEventKind::CheckpointCreated {
        checkpoint_id: cp.id.clone(),
        summary: cp.summary,
        file_path: Some(from.to_string()),
        action: Some("rename".into()),
        insertions: Some(0),
        deletions: Some(0),
    });
    if let Some(parent) = dest.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::rename(&src, &dest)?;
    Ok(format!("Renamed {from} -> {to} (checkpoint: {})", cp.id))
}
