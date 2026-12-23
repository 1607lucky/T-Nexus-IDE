use std::fs;
use std::path::{Path, PathBuf};

use anyhow::{bail, Context, Result};
use grep_regex::{RegexMatcher, RegexMatcherBuilder};
use grep_searcher::sinks::UTF8;
use grep_searcher::{BinaryDetection, SearcherBuilder};
use ignore::WalkBuilder;
use serde_json::Value;

use crate::sandbox::{resolve_multi_root, resolve_safe_path, root_folder_name};

const MAX_DIR_ENTRIES: usize = 200;
const MAX_GREP_MATCHES: usize = 120;
const MAX_GREP_MATCHES_PER_FILE: usize = 15;
const MAX_GREP_LINE_CHARS: usize = 200;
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
    let use_regex = args.get("regex").and_then(Value::as_bool).unwrap_or(false);
    let glob = args
        .get("glob")
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string();

    let owned_roots = roots.to_vec();
    tokio::task::spawn_blocking(move || {
        grep_sync(
            &owned_roots,
            &rel_sub,
            &query,
            case_sensitive,
            use_regex,
            &glob,
        )
    })
    .await?
}

fn grep_sync(
    roots: &[PathBuf],
    rel_sub: &str,
    query: &str,
    case_sensitive: bool,
    use_regex: bool,
    glob: &str,
) -> Result<String> {
    let compiled = compile_matcher(query, case_sensitive, use_regex)?;
    let mut matches = Vec::new();
    let multi = roots.len() > 1;
    if multi && (rel_sub.is_empty() || rel_sub == ".") {
        for root in roots {
            let prefix = format!("{}/", root_folder_name(root));
            walk_grep(root, root, &prefix, &compiled, glob, &mut matches);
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
        walk_grep(root, &start_dir, &prefix, &compiled, glob, &mut matches);
    }
    if matches.is_empty() {
        return Ok(format!("No matches found for `{query}`."));
    }
    let truncated = matches.len() >= MAX_GREP_MATCHES;
    let mut out = matches.join("\n");
    if truncated {
        out.push_str(&format!(
            "\n... [truncated at {MAX_GREP_MATCHES} matches; narrow with `path` or `glob`]"
        ));
    }
    Ok(out)
}

fn walk_grep(
    workspace_root: &Path,
    dir: &Path,
    display_prefix: &str,
    matcher: &RegexMatcher,
    glob: &str,
    matches: &mut Vec<String>,
) {
    let mut searcher = SearcherBuilder::new()
        .binary_detection(BinaryDetection::quit(b'\x00'))
        .line_number(true)
        .build();
    let walker = WalkBuilder::new(dir)
        .hidden(false)
        .git_ignore(true)
        .git_global(true)
        .filter_entry(|e| {
            let name = e.file_name().to_string_lossy();
            !(e.file_type().is_some_and(|ft| ft.is_dir()) && SKIP_DIRS.contains(&name.as_ref()))
        })
        .build();
    for entry in walker.flatten() {
        if matches.len() >= MAX_GREP_MATCHES {
            break;
        }
        if !entry.file_type().is_some_and(|ft| ft.is_file()) {
            continue;
        }
        let path = entry.path();
        let Ok(rel) = path.strip_prefix(workspace_root) else {
            continue;
        };
        let rel_str = rel.to_string_lossy().replace('\\', "/");
        if resolve_safe_path(workspace_root, &rel_str).is_err() {
            continue;
        }
        let name = entry.file_name().to_string_lossy();
        if !glob.is_empty()
            && !crate::tools::glob::glob_match(glob, &rel_str)
            && !crate::tools::glob::glob_match(glob, &name)
        {
            continue;
        }
        let label = format!("{display_prefix}{rel_str}");
        let mut per_file = 0usize;
        let _ = searcher.search_path(
            matcher,
            path,
            UTF8(|line_num, line| {
                if matches.len() >= MAX_GREP_MATCHES || per_file >= MAX_GREP_MATCHES_PER_FILE {
                    return Ok(false);
                }
                let trimmed: String = line.trim().chars().take(MAX_GREP_LINE_CHARS).collect();
                matches.push(format!("{label}:{line_num}: {trimmed}"));
                per_file += 1;
                Ok(matches.len() < MAX_GREP_MATCHES && per_file < MAX_GREP_MATCHES_PER_FILE)
            }),
        );
    }
}

fn compile_matcher(query: &str, case_sensitive: bool, use_regex: bool) -> Result<RegexMatcher> {
    let pattern = if use_regex {
        query.to_string()
    } else {
        regex::escape(query)
    };
    RegexMatcherBuilder::new()
        .case_insensitive(!case_sensitive)
        .build(&pattern)
        .map_err(|e| anyhow::anyhow!("Invalid grep pattern: {e}"))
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
