use std::collections::HashMap;
use std::fs;

use serde_json::{json, Value};

use crate::context::{candidate_roots, resolve_payload_workspace};
use crate::files;
use crate::host::HostState;
use crate::workspace::WorkspaceState;

const MAX_ITEMS: usize = 100;
const MAX_FILE_BYTES: u64 = 4 * 1024 * 1024;
const MAX_LCS_CELLS: usize = 1_000_000;

#[derive(Debug, PartialEq, Eq)]
pub struct NetDiff {
    pub unchanged: bool,
    pub insertions: usize,
    pub deletions: usize,
    pub action: &'static str,
}

/// Computes live net diff stats between each file's earliest checkpoint
/// baseline and its current on-disk state. Files whose content matches the
/// pre-edit baseline are reported as `unchanged: true` so the UI can drop
/// stale `+ins / -del` badges after the agent or user reverts changes.
pub async fn compute_stats(state: &HostState, payload: &Value) -> anyhow::Result<Vec<Value>> {
    let request_id = payload
        .get("requestId")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let workspace = resolve_payload_workspace(state, payload).await;
    let roots = candidate_roots(&workspace);
    let Some(items) = payload.get("items").and_then(|v| v.as_array()) else {
        return Ok(vec![result_frame(request_id, vec![])]);
    };
    if roots.is_empty() || items.is_empty() {
        return Ok(vec![result_frame(request_id, vec![])]);
    }
    let Ok(daemon) = state.daemon().await else {
        return Ok(vec![result_frame(request_id, vec![])]);
    };

    let mut stats = Vec::new();
    for item in items.iter().take(MAX_ITEMS) {
        let Some(file_path) = item.get("filePath").and_then(|v| v.as_str()) else {
            continue;
        };
        let Some(checkpoint_id) = item.get("checkpointId").and_then(|v| v.as_str()) else {
            continue;
        };
        let Some((orig_existed, orig_content)) =
            fetch_original(&daemon, &roots, checkpoint_id, file_path).await
        else {
            continue;
        };
        let Some((curr_existed, curr_content)) = read_current_text(&workspace, file_path) else {
            continue;
        };
        let diff = compute_net_diff(orig_existed, &orig_content, curr_existed, &curr_content);
        stats.push(json!({
            "filePath": file_path,
            "unchanged": diff.unchanged,
            "insertions": diff.insertions,
            "deletions": diff.deletions,
            "action": diff.action,
        }));
    }
    Ok(vec![result_frame(request_id, stats)])
}

fn result_frame(request_id: &str, stats: Vec<Value>) -> Value {
    json!({
        "type": "checkpoint/statsResult",
        "payload": {
            "requestId": request_id,
            "stats": stats,
        }
    })
}

async fn fetch_original(
    daemon: &crate::daemon::DaemonClient,
    roots: &[String],
    checkpoint_id: &str,
    file_path: &str,
) -> Option<(bool, String)> {
    for root in roots {
        if let Ok(found) = daemon
            .request(
                "checkpoint/original",
                json!({
                    "workspace_root": root,
                    "checkpoint_id": checkpoint_id,
                    "file_path": file_path
                }),
            )
            .await
        {
            let existed = found
                .get("existed")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            let content = found
                .get("content")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string();
            return Some((existed, content));
        }
    }
    None
}

fn read_current_text(workspace: &WorkspaceState, file_path: &str) -> Option<(bool, String)> {
    let abs = files::resolve_in_workspace(workspace, file_path).ok()?;
    let meta = match fs::metadata(&abs) {
        Ok(m) => m,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
            return Some((false, String::new()));
        }
        Err(_) => return None,
    };
    if !meta.is_file() || meta.len() > MAX_FILE_BYTES {
        return None;
    }
    let text = fs::read_to_string(&abs).ok()?;
    Some((true, text))
}

pub fn compute_net_diff(
    orig_existed: bool,
    original: &str,
    curr_existed: bool,
    current: &str,
) -> NetDiff {
    if orig_existed == curr_existed && original == current {
        return NetDiff {
            unchanged: true,
            insertions: 0,
            deletions: 0,
            action: "modify",
        };
    }
    let action = match (orig_existed, curr_existed) {
        (false, true) => "create",
        (true, false) => "delete",
        _ => "modify",
    };
    let old_lines: Vec<&str> = if orig_existed {
        original.lines().collect()
    } else {
        Vec::new()
    };
    let new_lines: Vec<&str> = if curr_existed {
        current.lines().collect()
    } else {
        Vec::new()
    };
    let (insertions, deletions) = diff_line_counts(&old_lines, &new_lines);
    NetDiff {
        unchanged: false,
        insertions,
        deletions,
        action,
    }
}

fn diff_line_counts(old: &[&str], new: &[&str]) -> (usize, usize) {
    let mut prefix = 0;
    let min_len = old.len().min(new.len());
    while prefix < min_len && old[prefix] == new[prefix] {
        prefix += 1;
    }
    let mut old_end = old.len();
    let mut new_end = new.len();
    while old_end > prefix && new_end > prefix && old[old_end - 1] == new[new_end - 1] {
        old_end -= 1;
        new_end -= 1;
    }
    let old_mid = &old[prefix..old_end];
    let new_mid = &new[prefix..new_end];
    if old_mid.is_empty() || new_mid.is_empty() {
        return (new_mid.len(), old_mid.len());
    }
    if old_mid.len().saturating_mul(new_mid.len()) <= MAX_LCS_CELLS {
        let lcs = lcs_len(old_mid, new_mid);
        (new_mid.len() - lcs, old_mid.len() - lcs)
    } else {
        multiset_line_counts(old_mid, new_mid)
    }
}

fn lcs_len(a: &[&str], b: &[&str]) -> usize {
    let (short, long) = if a.len() <= b.len() { (a, b) } else { (b, a) };
    let mut prev = vec![0usize; short.len() + 1];
    let mut curr = vec![0usize; short.len() + 1];
    for &line_l in long {
        for (j, &line_s) in short.iter().enumerate() {
            curr[j + 1] = if line_l == line_s {
                prev[j] + 1
            } else {
                prev[j + 1].max(curr[j])
            };
        }
        std::mem::swap(&mut prev, &mut curr);
        curr.fill(0);
    }
    prev[short.len()]
}

fn multiset_line_counts(old: &[&str], new: &[&str]) -> (usize, usize) {
    let mut counts: HashMap<&str, isize> = HashMap::new();
    for &line in old {
        *counts.entry(line).or_insert(0) -= 1;
    }
    for &line in new {
        *counts.entry(line).or_insert(0) += 1;
    }
    let mut ins = 0usize;
    let mut del = 0usize;
    for delta in counts.into_values() {
        if delta > 0 {
            ins += delta as usize;
        } else if delta < 0 {
            del += (-delta) as usize;
        }
    }
    (ins, del)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reverted_file_reports_unchanged() {
        let diff = compute_net_diff(true, "a\nb\nc\n", true, "a\nb\nc\n");
        assert!(diff.unchanged);
        assert_eq!(diff.insertions, 0);
        assert_eq!(diff.deletions, 0);
    }

    #[test]
    fn created_then_deleted_file_reports_unchanged() {
        let diff = compute_net_diff(false, "", false, "");
        assert!(diff.unchanged);
        assert_eq!(diff.insertions, 0);
        assert_eq!(diff.deletions, 0);
    }

    #[test]
    fn computes_net_insertions_and_deletions() {
        let diff = compute_net_diff(true, "a\nb\nc\n", true, "a\nb1\nb2\nc\n");
        assert!(!diff.unchanged);
        assert_eq!(diff.action, "modify");
        assert_eq!(diff.insertions, 2);
        assert_eq!(diff.deletions, 1);
    }

    #[test]
    fn detects_create_and_delete_actions() {
        let created = compute_net_diff(false, "", true, "x\ny\n");
        assert_eq!(created.action, "create");
        assert_eq!((created.insertions, created.deletions), (2, 0));

        let deleted = compute_net_diff(true, "x\ny\nz\n", false, "");
        assert_eq!(deleted.action, "delete");
        assert_eq!((deleted.insertions, deleted.deletions), (0, 3));
    }
}
