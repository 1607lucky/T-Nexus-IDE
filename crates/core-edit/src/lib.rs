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
    pub insertions: u32,
    pub deletions: u32,
}

/// Applies one or more search/replace blocks using a 3-tier strategy:
/// 1. Exact substring match
/// 2. Line-trimmed match (ignores trailing whitespace differences)
/// 3. Indentation-insensitive match (preserves target indentation)
pub fn apply_search_replace(original: &str, blocks: &[SearchReplaceBlock]) -> Result<ApplyResult> {
    let uses_crlf = original.contains("\r\n");
    let normalized_orig = if uses_crlf {
        original.replace("\r\n", "\n")
    } else {
        original.to_string()
    };
    let mut updated = normalized_orig.clone();
    let mut strategies = Vec::new();
    let mut insertions = 0u32;
    let mut deletions = 0u32;

    for block in blocks {
        let search = block.search.replace("\r\n", "\n");
        let replace = block.replace.replace("\r\n", "\n");
        if search.is_empty() {
            bail!("Fast Apply search block cannot be empty");
        }
        let before = updated.clone();
        let (next, strategy) = if let Some(next) = try_exact_replace(&before, &search, &replace)? {
            (next, "exact")
        } else if let Some(next) = try_trimmed_line_replace(&before, &search, &replace) {
            (next, "trimmed-lines")
        } else if let Some(next) = try_indent_insensitive_replace(&before, &search, &replace) {
            (next, "indent-fuzzy")
        } else {
            bail!(
                "Fast Apply could not locate search block (first line: {:?})",
                search.lines().next().unwrap_or("")
            );
        };
        let (ins, del) = line_change_counts(&before, &next);
        insertions += ins;
        deletions += del;
        updated = next;
        strategies.push(strategy);
    }

    let diff_summary = simple_line_diff(&normalized_orig, &updated);
    let final_content = if uses_crlf {
        updated.replace('\n', "\r\n")
    } else {
        updated
    };
    Ok(ApplyResult {
        content: final_content,
        match_strategy: strategies.join(", "),
        diff_summary,
        insertions,
        deletions,
    })
}

/// Counts added/removed lines using common prefix/suffix trimming.
pub fn line_change_counts(before: &str, after: &str) -> (u32, u32) {
    let old_lines: Vec<&str> = before.lines().collect();
    let new_lines: Vec<&str> = after.lines().collect();
    let mut prefix = 0;
    while prefix < old_lines.len()
        && prefix < new_lines.len()
        && old_lines[prefix] == new_lines[prefix]
    {
        prefix += 1;
    }
    let mut suffix = 0;
    while suffix < old_lines.len().saturating_sub(prefix)
        && suffix < new_lines.len().saturating_sub(prefix)
        && old_lines[old_lines.len() - 1 - suffix] == new_lines[new_lines.len() - 1 - suffix]
    {
        suffix += 1;
    }
    let deletions = old_lines.len().saturating_sub(prefix + suffix) as u32;
    let insertions = new_lines.len().saturating_sub(prefix + suffix) as u32;
    (insertions, deletions)
}

/// Merges a model snippet into an existing file using Fast Apply heuristics.
pub fn apply_snippet(original: &str, snippet: &str) -> Result<ApplyResult> {
    let trimmed = snippet.trim();
    if original.trim().is_empty() {
        let content = snippet.to_string();
        let (insertions, deletions) = line_change_counts(original, &content);
        return Ok(ApplyResult {
            content,
            match_strategy: "empty-file".to_string(),
            diff_summary: simple_line_diff(original, snippet),
            insertions,
            deletions,
        });
    }
    if original.contains(trimmed) {
        return Ok(ApplyResult {
            content: original.to_string(),
            match_strategy: "already-present".to_string(),
            diff_summary: String::new(),
            insertions: 0,
            deletions: 0,
        });
    }
    if trimmed.lines().count() >= original.lines().count().saturating_sub(2)
        && trimmed.lines().count() > 8
    {
        let content = snippet.to_string();
        let (insertions, deletions) = line_change_counts(original, &content);
        return Ok(ApplyResult {
            content,
            match_strategy: "full-rewrite".to_string(),
            diff_summary: simple_line_diff(original, snippet),
            insertions,
            deletions,
        });
    }
    let first = trimmed.lines().next().unwrap_or("").trim();
    if first.len() >= 8 {
        if let Some(start) = original.lines().position(|l| l.trim() == first) {
            let orig_lines: Vec<&str> = original.lines().collect();
            let snip_lines: Vec<&str> = trimmed.lines().collect();
            let end = (start + snip_lines.len()).min(orig_lines.len());
            let search = orig_lines[start..end].join("\n");
            return apply_search_replace(
                original,
                &[SearchReplaceBlock {
                    search,
                    replace: trimmed.to_string(),
                }],
            );
        }
    }
    let content = format!("{}\n{}\n", original.trim_end(), snippet);
    let (insertions, deletions) = line_change_counts(original, &content);
    Ok(ApplyResult {
        content,
        match_strategy: "append".to_string(),
        diff_summary: simple_line_diff(original, snippet),
        insertions,
        deletions,
    })
}

fn try_exact_replace(content: &str, search: &str, replace: &str) -> Result<Option<String>> {
    let count = content.matches(search).count();
    if count == 0 {
        return Ok(None);
    }
    if count > 1 {
        bail!(
            "Fast Apply search block matched {count} locations; include more surrounding context to make it unique"
        );
    }
    Ok(Some(content.replacen(search, replace, 1)))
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

    #[test]
    fn rejects_empty_and_ambiguous_search_and_preserves_crlf() {
        assert!(apply_search_replace(
            "a\nb\n",
            &[SearchReplaceBlock {
                search: "".into(),
                replace: "x".into(),
            }]
        )
        .is_err());

        let ambig = apply_search_replace(
            "foo();\nfoo();\n",
            &[SearchReplaceBlock {
                search: "foo();".into(),
                replace: "bar();".into(),
            }],
        );
        assert!(ambig.is_err());

        let crlf = apply_search_replace(
            "line1\r\nline2\r\n",
            &[SearchReplaceBlock {
                search: "line2".into(),
                replace: "line2_new".into(),
            }],
        )
        .unwrap();
        assert_eq!(crlf.content, "line1\r\nline2_new\r\n");
    }
}
