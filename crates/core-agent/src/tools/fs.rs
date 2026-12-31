use std::fs;
use std::path::PathBuf;

use anyhow::{Context, Result};
use base64::Engine;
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
    if let Some(buf) = crate::buffers::read_buffer(rel) {
        return Ok(number_lines(rel, &buf, args));
    }
    if is_image_path(&target) {
        return read_image_as_data_url(rel, &target);
    }
    if rel.ends_with(".ipynb") {
        return read_notebook(rel, &target, args);
    }
    if rel.to_ascii_lowercase().ends_with(".pdf") {
        return super::pdf::read_pdf_text(rel, &target);
    }
    let content = fs::read_to_string(&target).with_context(|| format!("Failed to read {rel}"))?;
    Ok(number_lines(rel, &content, args))
}

fn number_lines(rel: &str, content: &str, args: &Value) -> String {
    const MAX_READ_BYTES: usize = 46_080;
    const MAX_READ_LINES: usize = 800;

    let lines: Vec<&str> = content.lines().collect();
    let total = lines.len();
    if total == 0 {
        return format!("File {rel} is empty (0 lines).");
    }

    let start = args
        .get("start_line")
        .and_then(|v| v.as_u64())
        .unwrap_or(1)
        .max(1) as usize;
    let requested_end = args
        .get("end_line")
        .and_then(|v| v.as_u64())
        .map(|e| e as usize)
        .unwrap_or(total)
        .max(start)
        .min(total);
    let end = requested_end.min(start + MAX_READ_LINES - 1);

    if start > total {
        return format!("File {rel} has only {total} lines.");
    }

    let numbered: Vec<String> = lines[(start - 1)..end]
        .iter()
        .enumerate()
        .map(|(i, line)| format!("{}: {}", start + i, line))
        .collect();
    let header = format!("Showing lines {start}-{end} of {total}\n");
    let joined = format!("{header}{}", numbered.join("\n"));
    if joined.len() <= MAX_READ_BYTES {
        if end < requested_end {
            return format!(
                "{joined}\n... [capped at {MAX_READ_LINES} lines; total {total} lines in {rel}. Use start_line/end_line to read further]"
            );
        }
        return joined;
    }
    let mut cut = MAX_READ_BYTES;
    while cut > 0 && !joined.is_char_boundary(cut) {
        cut -= 1;
    }
    format!(
        "{}\n... [truncated at {} bytes; total {} lines in {rel}. Use start_line/end_line to read specific sections]",
        &joined[..cut],
        MAX_READ_BYTES,
        total
    )
}

fn is_image_path(path: &std::path::Path) -> bool {
    matches!(
        path.extension()
            .and_then(|e| e.to_str())
            .map(|s| s.to_ascii_lowercase())
            .as_deref(),
        Some("png" | "jpg" | "jpeg" | "gif" | "webp" | "bmp")
    )
}

fn read_image_as_data_url(rel: &str, target: &std::path::Path) -> Result<String> {
    let bytes = fs::read(target).with_context(|| format!("Failed to read image {rel}"))?;
    if bytes.len() > 2 * 1024 * 1024 {
        anyhow::bail!("Image {rel} exceeds 2MB");
    }
    let mime = match target.extension().and_then(|e| e.to_str()).unwrap_or("png") {
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        _ => "image/png",
    };
    Ok(format!(
        "IMAGE:{rel}\ndata:{mime};base64,{}",
        base64::engine::general_purpose::STANDARD.encode(&bytes)
    ))
}

fn read_notebook(rel: &str, target: &std::path::Path, args: &Value) -> Result<String> {
    let raw = fs::read_to_string(target).with_context(|| format!("Failed to read {rel}"))?;
    let parsed: Value = serde_json::from_str(&raw).unwrap_or(json_null());
    let Some(cells) = parsed.get("cells").and_then(Value::as_array) else {
        return Ok(number_lines(rel, &raw, args));
    };
    let mut out = Vec::new();
    for (idx, cell) in cells.iter().enumerate() {
        let kind = cell
            .get("cell_type")
            .and_then(Value::as_str)
            .unwrap_or("code");
        let source = match cell.get("source") {
            Some(Value::Array(lines)) => lines
                .iter()
                .filter_map(Value::as_str)
                .collect::<Vec<_>>()
                .join(""),
            Some(Value::String(s)) => s.clone(),
            _ => String::new(),
        };
        out.push(format!("--- cell {idx} ({kind}) ---\n{source}"));
    }
    Ok(number_lines(rel, &out.join("\n"), args))
}

fn json_null() -> Value {
    Value::Null
}

pub fn generate_image_placeholder<F>(
    roots: &[PathBuf],
    session_id: &str,
    args: &Value,
    emit: &mut F,
) -> Result<String>
where
    F: FnMut(AgentEventKind),
{
    let prompt = args
        .get("prompt")
        .and_then(Value::as_str)
        .unwrap_or("image");
    let path = args
        .get("path")
        .and_then(Value::as_str)
        .unwrap_or("generated.svg");
    let svg = format!(
        "<svg xmlns='http://www.w3.org/2000/svg' width='640' height='360'><rect width='100%' height='100%' fill='#1e1e1e'/><text x='24' y='48' fill='#ddd' font-size='20'>{}</text></svg>",
        prompt.replace(['<', '>'], "")
    );
    write_file(
        roots,
        session_id,
        &serde_json::json!({ "path": path, "content": svg }),
        emit,
    )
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
    fs::write(&target, &applied.content)?;
    emit(AgentEventKind::CheckpointCreated {
        checkpoint_id: cp.id.clone(),
        summary: cp.summary,
        file_path: Some(rel.to_string()),
        action: Some("modify".into()),
        insertions: Some(applied.insertions),
        deletions: Some(applied.deletions),
    });

    Ok(format!(
        "Edited {rel} (strategy: {}, checkpoint: {})\n{}",
        applied.match_strategy, cp.id, applied.diff_summary
    ))
}

pub fn multi_edit<F>(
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
        .context("Missing `path` argument")?;
    let edits_arr = args
        .get("edits")
        .and_then(Value::as_array)
        .filter(|a| !a.is_empty())
        .context("Missing non-empty `edits` array")?;
    let mut blocks = Vec::with_capacity(edits_arr.len());
    for item in edits_arr {
        let search = item
            .get("search")
            .and_then(Value::as_str)
            .context("Each edit requires `search`")?;
        let replace = item
            .get("replace")
            .and_then(Value::as_str)
            .context("Each edit requires `replace`")?;
        blocks.push(SearchReplaceBlock {
            search: search.to_string(),
            replace: replace.to_string(),
        });
    }
    let (workspace_root, target, inner) = resolve_multi_root(roots, rel)?;
    let original = fs::read_to_string(&target).with_context(|| format!("Failed to read {rel}"))?;
    let applied = apply_search_replace(&original, &blocks)?;
    let cp = CheckpointManager::create_snapshot(
        workspace_root,
        session_id,
        &format!("Multi-edit {rel}"),
        &[inner],
    )?;
    fs::write(&target, &applied.content)?;
    emit(AgentEventKind::CheckpointCreated {
        checkpoint_id: cp.id.clone(),
        summary: cp.summary,
        file_path: Some(rel.to_string()),
        action: Some("modify".into()),
        insertions: Some(applied.insertions),
        deletions: Some(applied.deletions),
    });
    Ok(format!(
        "Applied {} edits to {rel} (strategy: {}, checkpoint: {})\n{}",
        blocks.len(),
        applied.match_strategy,
        cp.id,
        applied.diff_summary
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
    let existed = target.is_file();
    let original = if existed {
        fs::read_to_string(&target).unwrap_or_default()
    } else {
        String::new()
    };
    let cp = CheckpointManager::create_snapshot(
        workspace_root,
        session_id,
        &format!("Write {rel}"),
        &[inner],
    )?;
    let (insertions, deletions) = tnexus_edit::line_change_counts(&original, content);
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::write(&target, content)?;
    emit(AgentEventKind::CheckpointCreated {
        checkpoint_id: cp.id.clone(),
        summary: cp.summary,
        file_path: Some(rel.to_string()),
        action: Some(if existed { "modify" } else { "create" }.into()),
        insertions: Some(insertions),
        deletions: Some(deletions),
    });
    Ok(format!(
        "Wrote {rel} ({} bytes, checkpoint: {})",
        content.len(),
        cp.id
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn number_lines_clamps_inverted_or_zero_end_line() {
        let out = number_lines(
            "a.txt",
            "l1\nl2\nl3\n",
            &json!({ "start_line": 2, "end_line": 1 }),
        );
        assert_eq!(out, "Showing lines 2-2 of 3\n2: l2");
        let out_zero = number_lines(
            "a.txt",
            "l1\nl2\n",
            &json!({ "start_line": 2, "end_line": 0 }),
        );
        assert_eq!(out_zero, "Showing lines 2-2 of 2\n2: l2");
    }
}
