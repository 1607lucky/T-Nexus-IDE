use std::fs;
use std::path::{Path, PathBuf};

use anyhow::{bail, Context, Result};
use serde_json::Value;

use crate::sandbox::{resolve_multi_root, resolve_safe_path, root_folder_name};

const MAX_DIR_ENTRIES: usize = 200;
const MAX_GREP_MATCHES: usize = 60;
const MAX_GREP_LINE_CHARS: usize = 200;
const MAX_GREP_FILE_BYTES: u64 = 512 * 1024;
const SKIP_DIRS: &[&str] = &[
    ".git",
    ".t-nexus",
    "node_modules",
    "target",
    "dist",
    ".next",
    "build",
    "out",
];

/// Lists files and subdirectories inside a workspace-relative directory.
/// In multi-root workspaces, `path: "."` lists all top-level workspace folders.
pub fn list_dir(roots: &[PathBuf], args: &Value) -> Result<String> {
    let rel = args
        .get("path")
        .and_then(Value::as_str)
        .unwrap_or(".")
        .trim();
    if roots.len() > 1 && (rel.is_empty() || rel == ".") {
        let lines: Vec<String> = roots
            .iter()
            .map(|r| format!("{}/  ({})", root_folder_name(r), r.display()))
            .collect();
        return Ok(lines.join("\n"));
    }

    let (workspace_root, target, inner) = if rel.is_empty() || rel == "." {
        (roots[0].as_path(), roots[0].clone(), ".".to_string())
    } else {
        resolve_multi_root(roots, rel)?
    };
    if !target.is_dir() {
        bail!("Path is not a directory: {rel}");
    }

    let mut items = Vec::new();
    for entry in fs::read_dir(&target).with_context(|| format!("Failed to read dir: {rel}"))? {
        let Ok(entry) = entry else {
            continue;
        };
        let name = entry.file_name().to_string_lossy().to_string();
        if SKIP_DIRS.contains(&name.as_str()) {
            continue;
        }
        let child_rel = if inner.is_empty() || inner == "." {
            name.clone()
        } else {
            format!("{}/{name}", inner.trim_end_matches('/'))
        };
        if resolve_safe_path(workspace_root, &child_rel).is_err() {
            continue;
        }
        let is_dir = entry.file_type().map(|t| t.is_dir()).unwrap_or(false);
        items.push(if is_dir { format!("{name}/") } else { name });
    }
    items.sort();
    let total = items.len();
    items.truncate(MAX_DIR_ENTRIES);
    if items.is_empty() {
        return Ok(format!("Directory `{rel}` is empty."));
    }
    let mut out = items.join("\n");
    if total > MAX_DIR_ENTRIES {
        out.push_str(&format!(
            "\n... ({} more entries truncated)",
            total - MAX_DIR_ENTRIES
        ));
    }
    Ok(out)
}

/// Searches workspace files for a keyword or phrase (case-insensitive by default).
pub async fn grep_search(roots: &[PathBuf], args: &Value) -> Result<String> {
    let query = args
        .get("query")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string();
    if query.is_empty() {
        bail!("Missing required `query` parameter");
    }
    let rel_sub = args
        .get("path")
        .and_then(Value::as_str)
        .unwrap_or(".")
        .trim()
        .to_string();
    let case_sensitive = args
        .get("case_sensitive")
        .and_then(Value::as_bool)
        .unwrap_or(false);

    let owned_roots = roots.to_vec();
    tokio::task::spawn_blocking(move || grep_sync(&owned_roots, &rel_sub, &query, case_sensitive))
        .await?
}

fn grep_sync(
    roots: &[PathBuf],
    rel_sub: &str,
    query: &str,
    case_sensitive: bool,
) -> Result<String> {
    let needle = if case_sensitive {
        query.to_string()
    } else {
        query.to_ascii_lowercase()
    };
    let mut matches = Vec::new();
    let multi = roots.len() > 1;
    if multi && (rel_sub.is_empty() || rel_sub == ".") {
        for root in roots {
            let prefix = format!("{}/", root_folder_name(root));
            walk_grep(root, root, &prefix, &needle, case_sensitive, &mut matches);
        }
    } else {
        let (root, start_dir, _inner) = if rel_sub.is_empty() || rel_sub == "." {
            (roots[0].as_path(), roots[0].clone(), ".".to_string())
        } else {
            resolve_multi_root(roots, rel_sub)?
        };
        let prefix = if multi {
            format!("{}/", root_folder_name(root))
        } else {
            String::new()
        };
        walk_grep(
            root,
            &start_dir,
            &prefix,
            &needle,
            case_sensitive,
            &mut matches,
        );
    }
    if matches.is_empty() {
        return Ok(format!("No matches found for `{query}`."));
    }
    Ok(matches.join("\n"))
}

fn walk_grep(
    workspace_root: &Path,
    dir: &Path,
    display_prefix: &str,
    needle: &str,
    case_sensitive: bool,
    matches: &mut Vec<String>,
) {
    if matches.len() >= MAX_GREP_MATCHES {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        if matches.len() >= MAX_GREP_MATCHES {
            return;
        }
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();
        if SKIP_DIRS.contains(&name.as_str()) {
            continue;
        }
        let Ok(rel) = path.strip_prefix(workspace_root) else {
            continue;
        };
        let rel_str = rel.to_string_lossy().replace('\\', "/");
        if resolve_safe_path(workspace_root, &rel_str).is_err() {
            continue;
        }
        if path.is_dir() {
            walk_grep(
                workspace_root,
                &path,
                display_prefix,
                needle,
                case_sensitive,
                matches,
            );
        } else if path
            .metadata()
            .map(|m| m.len() <= MAX_GREP_FILE_BYTES)
            .unwrap_or(false)
        {
            let label = format!("{display_prefix}{rel_str}");
            scan_file(&path, &label, needle, case_sensitive, matches);
        }
    }
}

fn scan_file(
    path: &Path,
    rel_str: &str,
    needle: &str,
    case_sensitive: bool,
    matches: &mut Vec<String>,
) {
    let Ok(content) = fs::read_to_string(path) else {
        return;
    };
    for (idx, line) in content.lines().enumerate() {
        if matches.len() >= MAX_GREP_MATCHES {
            return;
        }
        let hit = if case_sensitive {
            line.contains(needle)
        } else {
            line.to_ascii_lowercase().contains(needle)
        };
        if hit {
            let trimmed: String = line.trim().chars().take(MAX_GREP_LINE_CHARS).collect();
            matches.push(format!("{rel_str}:{}: {trimmed}", idx + 1));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[tokio::test]
    async fn lists_and_greps_workspace_respecting_sensitive_files() {
        let dir = std::env::temp_dir().join(format!("tnexus-explore-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join("src")).unwrap();
        fs::write(dir.join("src/app.rs"), "fn greet_nexus() {}\n").unwrap();
        fs::write(dir.join(".env"), "SECRET_KEY=greet_nexus\n").unwrap();

        let roots = vec![dir.clone()];
        let listed = list_dir(&roots, &json!({ "path": "." })).unwrap();
        assert!(listed.contains("src/"));
        assert!(!listed.contains(".env"));

        let grepped = grep_search(&roots, &json!({ "query": "greet_nexus" }))
            .await
            .unwrap();
        assert!(grepped.contains("src/app.rs:1:"));
        assert!(!grepped.contains(".env"));

        let _ = fs::remove_dir_all(&dir);
    }
}
