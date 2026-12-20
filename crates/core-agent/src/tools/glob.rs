use std::path::PathBuf;

use anyhow::{bail, Result};
use ignore::WalkBuilder;
use serde_json::Value;

use crate::sandbox::{resolve_multi_root, resolve_safe_path, root_folder_name};

const MAX_GLOB_HITS: usize = 200;

pub fn glob_file_search(roots: &[PathBuf], args: &Value) -> Result<String> {
    let pattern = args
        .get("pattern")
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim();
    if pattern.is_empty() {
        bail!("Missing required `pattern` parameter");
    }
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
                pattern,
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
        collect_glob(root, &start, pattern, &prefix, &mut hits);
    }
    if hits.is_empty() {
        return Ok(format!("No files matched `{pattern}`."));
    }
    hits.sort();
    hits.truncate(MAX_GLOB_HITS);
    Ok(hits.join("\n"))
}

fn collect_glob(
    workspace_root: &std::path::Path,
    start: &std::path::Path,
    pattern: &str,
    prefix: &str,
    hits: &mut Vec<String>,
) {
    let walker = WalkBuilder::new(start)
        .hidden(false)
        .git_ignore(true)
        .add_custom_ignore_filename(".t-nexusignore")
        .add_custom_ignore_filename(".cursorignore")
        .build();
    for entry in walker.flatten() {
        if hits.len() >= MAX_GLOB_HITS {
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
        if glob_match(pattern, &rel_str)
            || glob_match(pattern, entry.file_name().to_string_lossy().as_ref())
        {
            hits.push(format!("{prefix}{rel_str}"));
        }
    }
}

pub fn glob_match(pattern: &str, text: &str) -> bool {
    glob_match_inner(pattern.as_bytes(), text.as_bytes())
}

fn glob_match_inner(pat: &[u8], text: &[u8]) -> bool {
    if pat.is_empty() {
        return text.is_empty();
    }
    if pat.starts_with(b"**") {
        let rest = if pat.get(2) == Some(&b'/') {
            &pat[3..]
        } else {
            &pat[2..]
        };
        if glob_match_inner(rest, text) {
            return true;
        }
        for i in 0..text.len() {
            if glob_match_inner(pat, &text[i + 1..]) {
                return true;
            }
        }
        return false;
    }
    match pat[0] {
        b'*' => {
            if glob_match_inner(&pat[1..], text) {
                return true;
            }
            if !text.is_empty() && text[0] != b'/' {
                return glob_match_inner(pat, &text[1..]);
            }
            false
        }
        b'?' => !text.is_empty() && text[0] != b'/' && glob_match_inner(&pat[1..], &text[1..]),
        ch => !text.is_empty() && text[0] == ch && glob_match_inner(&pat[1..], &text[1..]),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_star_and_double_star() {
        assert!(glob_match("*.rs", "main.rs"));
        assert!(glob_match("**/*.rs", "src/lib.rs"));
        assert!(!glob_match("*.ts", "main.rs"));
    }
}
