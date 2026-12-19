//! Fast Apply fuzzy patch engine & unified diff generator.

use anyhow::{bail, Result};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SearchReplaceBlock {
    pub search: String,
    pub replace: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ApplyResult {
    pub content: String,
    pub match_strategy: String,
    pub diff_summary: String,
}

/// Applies one or more search/replace blocks using a 3-tier strategy:
/// 1. Exact substring match
/// 2. Line-trimmed match (ignores trailing whitespace differences)
/// 3. Indentation-insensitive match (preserves target indentation)
pub fn apply_search_replace(original: &str, blocks: &[SearchReplaceBlock]) -> Result<ApplyResult> {
    let mut updated = original.to_string();
    let mut strategies = Vec::new();

    for block in blocks {
        if let Some(next) = try_exact_replace(&updated, &block.search, &block.replace) {
            updated = next;
            strategies.push("exact");
            continue;
        }
        if let Some(next) = try_trimmed_line_replace(&updated, &block.search, &block.replace) {
            updated = next;
            strategies.push("trimmed-lines");
            continue;
        }
        if let Some(next) = try_indent_insensitive_replace(&updated, &block.search, &block.replace)
        {
            updated = next;
            strategies.push("indent-fuzzy");
            continue;
        }

        bail!(
            "Fast Apply could not locate search block (first line: {:?})",
            block.search.lines().next().unwrap_or("")
        );
    }

    let diff_summary = simple_line_diff(original, &updated);
    Ok(ApplyResult {
        content: updated,
        match_strategy: strategies.join(", "),
        diff_summary,
    })
}

fn try_exact_replace(content: &str, search: &str, replace: &str) -> Option<String> {
    if content.contains(search) {
        Some(content.replacen(search, replace, 1))
    } else {
        None
    }
}

fn try_trimmed_line_replace(content: &str, search: &str, replace: &str) -> Option<String> {
    let src_lines: Vec<&str> = content.lines().collect();
    let needle_lines: Vec<&str> = search.lines().map(|l| l.trim_end()).collect();
    if needle_lines.is_empty() || needle_lines.len() > src_lines.len() {
        return None;
    }

    for i in 0..=(src_lines.len() - needle_lines.len()) {
        let matched = needle_lines
            .iter()
            .enumerate()
            .all(|(j, nl)| src_lines[i + j].trim_end() == *nl);
        if matched {
            let mut out = Vec::with_capacity(src_lines.len());
            out.extend_from_slice(&src_lines[..i]);
            out.extend(replace.lines());
            out.extend_from_slice(&src_lines[i + needle_lines.len()..]);
            let mut joined = out.join("\n");
            if content.ends_with('\n') {
                joined.push('\n');
            }
            return Some(joined);
        }
    }
    None
}

fn try_indent_insensitive_replace(content: &str, search: &str, replace: &str) -> Option<String> {
    let src_lines: Vec<&str> = content.lines().collect();
    let needle_lines: Vec<&str> = search.lines().map(|l| l.trim()).collect();
    if needle_lines.is_empty() || needle_lines.len() > src_lines.len() {
        return None;
    }

    for i in 0..=(src_lines.len() - needle_lines.len()) {
        let matched = needle_lines
            .iter()
            .enumerate()
            .all(|(j, nl)| src_lines[i + j].trim() == *nl);
        if matched {
            let target_indent: String = src_lines[i]
                .chars()
                .take_while(|c| c.is_whitespace())
                .collect();
            let search_indent_len = search
                .lines()
                .next()
                .map(|l| l.chars().take_while(|c| c.is_whitespace()).count())
                .unwrap_or(0);

            let reindented_replace: Vec<String> = replace
                .lines()
                .map(|line| {
                    if line.trim().is_empty() {
                        String::new()
                    } else {
                        let stripped = line
                            .chars()
                            .skip(
                                line.chars()
                                    .take_while(|c| c.is_whitespace())
                                    .count()
                                    .min(search_indent_len),
                            )
                            .collect::<String>();
                        format!("{target_indent}{stripped}")
                    }
                })
                .collect();

            let mut out: Vec<String> = src_lines[..i].iter().map(|s| s.to_string()).collect();
            out.extend(reindented_replace);
            out.extend(
                src_lines[i + needle_lines.len()..]
                    .iter()
                    .map(|s| s.to_string()),
            );
            let mut joined = out.join("\n");
            if content.ends_with('\n') {
                joined.push('\n');
            }
            return Some(joined);
        }
    }
    None
}

fn simple_line_diff(before: &str, after: &str) -> String {
    let old_lines: Vec<&str> = before.lines().collect();
    let new_lines: Vec<&str> = after.lines().collect();

    let mut prefix = 0;
    while prefix < old_lines.len()
        && prefix < new_lines.len()
        && old_lines[prefix] == new_lines[prefix]
    {
        prefix += 1;
    }

    let mut old_end = old_lines.len();
    let mut new_end = new_lines.len();
    while old_end > prefix && new_end > prefix && old_lines[old_end - 1] == new_lines[new_end - 1] {
        old_end -= 1;
        new_end -= 1;
    }

    let mut out = format!(
        "@@ -{},{} +{},{} @@\n",
        prefix + 1,
        old_end - prefix,
        prefix + 1,
        new_end - prefix
    );
    for line in &old_lines[prefix..old_end] {
        out.push_str(&format!("-{line}\n"));
    }
    for line in &new_lines[prefix..new_end] {
        out.push_str(&format!("+{line}\n"));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exact_match_replaces_block() {
        let src = "fn main() {\n    let x = 1;\n}\n";
        let res = apply_search_replace(
            src,
            &[SearchReplaceBlock {
                search: "let x = 1;".into(),
                replace: "let x = 42;".into(),
            }],
        )
        .unwrap();
        assert_eq!(res.match_strategy, "exact");
        assert!(res.content.contains("let x = 42;"));
        assert!(res.diff_summary.contains("-    let x = 1;"));
        assert!(res.diff_summary.contains("+    let x = 42;"));
    }

    #[test]
    fn indent_fuzzy_preserves_target_indentation() {
        let src = "fn demo() {\n        let a = 1;\n        let b = 2;\n}\n";
        let res = apply_search_replace(
            src,
            &[SearchReplaceBlock {
                search: "let a = 1;\nlet b = 2;".into(),
                replace: "let a = 10;\nlet b = 20;".into(),
            }],
        )
        .unwrap();
        assert_eq!(res.match_strategy, "indent-fuzzy");
        assert!(res
            .content
            .contains("        let a = 10;\n        let b = 20;"));
    }

    #[test]
    fn returns_error_when_block_missing() {
        let err = apply_search_replace(
            "fn main() {}",
            &[SearchReplaceBlock {
                search: "nonexistent()".into(),
                replace: "other()".into(),
            }],
        );
        assert!(err.is_err());
    }
}
