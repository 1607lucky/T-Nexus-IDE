use std::path::PathBuf;

use anyhow::{bail, Result};
use globset::{GlobBuilder, GlobMatcher};
use ignore::WalkBuilder;
use serde_json::Value;

use crate::sandbox::{resolve_multi_root, resolve_safe_path, root_folder_name};

const MAX_GLOB_HITS: usize = 500;
const MAX_GLOB_SCAN: usize = 5_000;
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

pub fn glob_file_search(roots: &[PathBuf], args: &Value) -> Result<String> {
    let pattern = args
        .get("pattern")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();
    if pattern.is_empty() {
        bail!("Missing required `pattern` parameter");
    }
    let Some(matcher) = compile_glob(pattern) else {
        bail!("Invalid glob pattern: {pattern}");
    };
    let rel = args
        .get("path")
        .and_then(Value::as_str)
        .unwrap_or(".")
        .trim();
    let mut hits = Vec::new();
    let multi = roots.len() > 1;
    if multi && (rel.is_empty() || rel == ".") {
        for root in roots {
            collect_glob(
                root,
                root,
                &matcher,
                &format!("{}/", root_folder_name(root)),
                &mut hits,
            );
        }
    } else {
        let (root, start, _) = if rel.is_empty() || rel == "." {
            (roots[0].as_path(), roots[0].clone(), ".".to_string())
        } else {
            resolve_multi_root(roots, rel)?
        };
        let prefix = if multi {
            format!("{}/", root_folder_name(root))
        } else {
            String::new()
        };
        collect_glob(root, &start, &matcher, &prefix, &mut hits);
    }
    if hits.is_empty() {
        return Ok(format!("No files matched `{pattern}`."));
    }
    let total_matched = hits.len();
    let capped_scan = total_matched >= MAX_GLOB_SCAN;
    hits.sort_by(|a, b| {
        let da = a.matches('/').count();
        let db = b.matches('/').count();
        da.cmp(&db).then_with(|| a.cmp(b))
    });
    let truncated = hits.len() > MAX_GLOB_HITS;
    hits.truncate(MAX_GLOB_HITS);
    let mut out = hits.join("\n");
    if truncated {
        let total_label = if capped_scan {
            format!("{total_matched}+")
        } else {
            total_matched.to_string()
        };
        out.push_str(&format!(
            "\n... [showing {MAX_GLOB_HITS} of {total_label} matched files (shallowest first); narrow with `path` or a more specific `pattern`]"
        ));
    }
    Ok(out)
}

fn collect_glob(
    workspace_root: &std::path::Path,
    start: &std::path::Path,
    matcher: &GlobMatcher,
    prefix: &str,
    hits: &mut Vec<String>,
) {
    let walker = WalkBuilder::new(start)
        .hidden(false)
        .git_ignore(true)
        .add_custom_ignore_filename(".t-nexusignore")
        .add_custom_ignore_filename(".cursorignore")
        .filter_entry(|e| {
            let name = e.file_name().to_string_lossy();
            !(e.file_type().is_some_and(|ft| ft.is_dir()) && SKIP_DIRS.contains(&name.as_ref()))
        })
        .build();
    for entry in walker.flatten() {
        if hits.len() >= MAX_GLOB_SCAN {
            return;
        }
        if !entry.file_type().map(|t| t.is_file()).unwrap_or(false) {
            continue;
        }
        let Ok(rel) = entry.path().strip_prefix(workspace_root) else {
            continue;
        };
        let rel_str = rel.to_string_lossy().replace('\\', "/");
        if resolve_safe_path(workspace_root, &rel_str).is_err() {
            continue;
        }
        if matcher.is_match(&rel_str)
            || matcher.is_match(entry.file_name().to_string_lossy().as_ref())
        {
            hits.push(format!("{prefix}{rel_str}"));
        }
    }
}

pub fn glob_match(pattern: &str, text: &str) -> bool {
    compile_glob(pattern).is_some_and(|matcher| matcher.is_match(text))
}

fn compile_glob(pattern: &str) -> Option<GlobMatcher> {
    GlobBuilder::new(pattern)
        .literal_separator(true)
        .build()
        .ok()
        .map(|glob| glob.compile_matcher())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_star_and_double_star() {
        assert!(glob_match("*.rs", "main.rs"));
        assert!(glob_match("**/*.rs", "src/lib.rs"));
        assert!(glob_match("**/*.rs", "main.rs"));
        assert!(glob_match("**/*build.rs", "crates/core-agent/build.rs"));
        assert!(!glob_match("*.ts", "main.rs"));
        assert!(!glob_match("src/*.rs", "src/nested/lib.rs"));
    }
}
