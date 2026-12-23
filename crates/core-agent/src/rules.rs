use std::fs;
use std::path::{Path, PathBuf};

const MAX_RULES_BYTES: usize = 24_000;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum RuleApply {
    Always,
    Auto,
    Requested,
    Manual,
}

struct ParsedRule {
    rel: String,
    apply: RuleApply,
    globs: Vec<String>,
    body: String,
    enabled: bool,
}

/// Loads always/auto rules into the system prompt.
pub fn load_workspace_rules(workspace_root: &Path) -> String {
    format_rules(&collect_parsed_rules(workspace_root, None), true)
}

/// Fetch-rules tool: include requested rules and glob matches for `path`.
pub fn load_rules_for_path(workspace_root: &Path, path: Option<&str>) -> String {
    let rules = collect_parsed_rules(workspace_root, path);
    let formatted = format_rules(&rules, false);
    if formatted.trim().is_empty() {
        "No matching rules.".to_string()
    } else {
        formatted
    }
}

pub fn format_multi_root_note(roots: &[PathBuf]) -> String {
    if roots.len() <= 1 {
        return String::new();
    }
    let list: Vec<String> = roots
        .iter()
        .map(|r| format!("- {}: {}", crate::sandbox::root_folder_name(r), r.display()))
        .collect();
    format!(
        "\n\n<multi_root_workspace>\nThis workspace contains {} root folders:\n{}\nUse `<folder_name>/<relative_path>` in file/search tools (or `list_dir` on `.`).\n</multi_root_workspace>",
        roots.len(),
        list.join("\n")
    )
}

fn collect_parsed_rules(workspace_root: &Path, match_path: Option<&str>) -> Vec<ParsedRule> {
    let mut files: Vec<PathBuf> = Vec::new();
    if crate::sandbox::is_unbound_workspace(workspace_root) {
        if let Some(global) = global_tnexus_dir() {
            push_if_file(&mut files, global.join("memories.md"));
        }
    } else {
        for root_file in [
            "AGENTS.md",
            "CLAUDE.md",
            ".cursorrules",
            ".t-nexus/memories.md",
        ] {
            push_if_file(&mut files, workspace_root.join(root_file));
        }
        collect_nested_agents(workspace_root, &mut files);
        collect_dir_rules(
            &workspace_root.join(".t-nexus/rules"),
            &["md", "txt", "mdc"],
            &mut files,
        );
        collect_dir_rules(
            &workspace_root.join(".cursor/rules"),
            &["mdc", "md"],
            &mut files,
        );
        if let Some(global) = global_tnexus_dir() {
            push_if_file(&mut files, global.join("memories.md"));
            collect_dir_rules(&global.join("rules"), &["md", "txt", "mdc"], &mut files);
        }
    }

    let mut parsed = Vec::new();
    for path in files {
        let Ok(mut content) = fs::read_to_string(&path) else {
            continue;
        };
        if path.file_name().and_then(|n| n.to_str()) == Some("memories.md") {
            content = clip_text(&content, 4_000);
        }
        let rel = path
            .strip_prefix(workspace_root)
            .unwrap_or(&path)
            .to_string_lossy()
            .to_string();
        let rule = parse_rule(rel, &content);
        if rule.enabled && should_include(&rule, match_path) {
            parsed.push(rule);
        }
    }
    parsed
}

fn should_include(rule: &ParsedRule, match_path: Option<&str>) -> bool {
    match rule.apply {
        RuleApply::Always => true,
        RuleApply::Manual => match_path.is_some(),
        RuleApply::Requested => match_path.is_some(),
        RuleApply::Auto => {
            if rule.globs.is_empty() {
                return true;
            }
            let Some(path) = match_path else {
                return false;
            };
            rule.globs
                .iter()
                .any(|g| crate::tools::glob::glob_match(g, path))
        }
    }
}

fn parse_rule(rel: String, content: &str) -> ParsedRule {
    let trimmed = content.trim();
    if let Some(rest) = trimmed.strip_prefix("---") {
        if let Some(end) = rest.find("\n---") {
            let front = &rest[..end];
            let body = rest[end + 4..].trim().to_string();
            let always = front.lines().any(|l| {
                let t = l.trim().to_ascii_lowercase();
                t == "alwaysapply: true" || t == "always_apply: true"
            });
            let globs = parse_globs(front);
            let apply = if always {
                RuleApply::Always
            } else if !globs.is_empty() {
                RuleApply::Auto
            } else if front.to_ascii_lowercase().contains("agent requested") {
                RuleApply::Requested
            } else if front.to_ascii_lowercase().contains("manual") {
                RuleApply::Manual
            } else {
                RuleApply::Always
            };
            let enabled = !front.lines().any(|l| {
                let t = l.trim().to_ascii_lowercase();
                t == "enabled: false" || t == "enabled:false"
            });
            return ParsedRule {
                rel,
                apply,
                globs,
                body,
                enabled,
            };
        }
    }
    ParsedRule {
        rel,
        apply: RuleApply::Always,
        globs: Vec::new(),
        body: trimmed.to_string(),
        enabled: true,
    }
}

fn parse_globs(front: &str) -> Vec<String> {
    let mut globs = Vec::new();
    for line in front.lines() {
        let t = line.trim();
        if let Some(rest) = t.strip_prefix("globs:") {
            let val = rest.trim().trim_matches(|c| c == '[' || c == ']');
            for part in val.split(',') {
                let g = part.trim().trim_matches('"').trim_matches('\'').to_string();
                if !g.is_empty() {
                    globs.push(g);
                }
            }
        }
    }
    globs
}

fn format_rules(rules: &[ParsedRule], wrap: bool) -> String {
    let sections: Vec<String> = rules
        .iter()
        .filter(|r| !r.body.trim().is_empty())
        .map(|r| format!("### Rule: {}\n{}", r.rel, r.body.trim()))
        .collect();
    if sections.is_empty() {
        return String::new();
    }
    let mut combined = if wrap {
        format!(
            "\n\n<workspace_rules>\n{}\n</workspace_rules>",
            sections.join("\n\n")
        )
    } else {
        sections.join("\n\n")
    };
    if combined.len() > MAX_RULES_BYTES {
        let mut end = MAX_RULES_BYTES;
        while !combined.is_char_boundary(end) {
            end -= 1;
        }
        combined.truncate(end);
        combined.push_str("\n... [rules truncated]");
        if wrap {
            combined.push_str("\n</workspace_rules>");
        }
    }
    combined
}

fn collect_nested_agents(root: &Path, files: &mut Vec<PathBuf>) {
    collect_nested_agents_at(root, files, 0);
}

fn collect_nested_agents_at(dir: &Path, files: &mut Vec<PathBuf>, depth: usize) {
    if depth > 4 {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        if !entry.file_type().is_ok_and(|t| t.is_dir()) {
            continue;
        }
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();
        if matches!(name.as_str(), ".git" | "node_modules" | "target" | "dist") {
            continue;
        }
        push_if_file(files, path.join("AGENTS.md"));
        collect_nested_agents_at(&path, files, depth + 1);
    }
}

fn collect_dir_rules(dir: &Path, exts: &[&str], out: &mut Vec<PathBuf>) {
    collect_dir_rules_at(dir, exts, out, 0);
}

fn collect_dir_rules_at(dir: &Path, exts: &[&str], out: &mut Vec<PathBuf>, depth: usize) {
    if depth > 4 {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let mut matched = Vec::new();
    for entry in entries.flatten() {
        let Ok(ft) = entry.file_type() else {
            continue;
        };
        let path = entry.path();
        if ft.is_dir() {
            collect_dir_rules_at(&path, exts, out, depth + 1);
            continue;
        }
        if !ft.is_file() {
            continue;
        }
        if path
            .extension()
            .and_then(|e| e.to_str())
            .is_some_and(|ext| exts.contains(&ext))
        {
            matched.push(path);
        }
    }
    matched.sort();
    out.extend(matched);
}

fn push_if_file(files: &mut Vec<PathBuf>, path: PathBuf) {
    if path.is_file() {
        files.push(path);
    }
}

fn clip_text(text: &str, max: usize) -> String {
    if text.len() <= max {
        return text.to_string();
    }
    let mut end = max;
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    format!("{}... [truncated]", &text[..end])
}

fn global_tnexus_dir() -> Option<PathBuf> {
    std::env::var("HOME")
        .or_else(|_| std::env::var("USERPROFILE"))
        .ok()
        .map(|h| PathBuf::from(h).join(".t-nexus"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn loads_agents_md_and_tnexus_and_cursor_rules() {
        let dir = std::env::temp_dir().join(format!("tnexus-rules-test-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join(".t-nexus/rules")).expect("create .t-nexus/rules");
        fs::create_dir_all(dir.join(".cursor/rules")).expect("create .cursor/rules");

        fs::write(dir.join("AGENTS.md"), "Always run verify.").expect("write AGENTS.md");
        fs::write(
            dir.join(".t-nexus/rules/01-style.md"),
            "Keep functions small.",
        )
        .expect("write tnexus rule");
        fs::write(dir.join(".t-nexus/memories.md"), "Prefer pnpm over yarn.")
            .expect("write memories");
        fs::write(dir.join(".cursor/rules/rust.mdc"), "No unwrap in prod.")
            .expect("write cursor rule");

        let rules = load_workspace_rules(&dir);
        assert!(rules.contains("Always run verify."));
        assert!(rules.contains("Keep functions small."));
        assert!(rules.contains("Prefer pnpm over yarn."));
        assert!(rules.contains("No unwrap in prod."));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn skips_disabled_rules() {
        let dir = std::env::temp_dir().join(format!("tnexus-rules-off-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join(".t-nexus/rules")).expect("create rules");
        fs::write(
            dir.join(".t-nexus/rules/off.md"),
            "---\nenabled: false\n---\n\nShould not load.",
        )
        .expect("write disabled rule");
        fs::write(dir.join("AGENTS.md"), "Keep this rule.").expect("write AGENTS.md");
        let rules = load_workspace_rules(&dir);
        assert!(rules.contains("Keep this rule."));
        assert!(!rules.contains("Should not load."));
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn truncates_oversized_rules_safely() {
        let dir = std::env::temp_dir().join(format!("tnexus-rules-big-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("create dir");
        fs::write(dir.join("AGENTS.md"), "规".repeat(10_000)).expect("write big rule");

        let rules = load_workspace_rules(&dir);
        assert!(rules.contains("[rules truncated]"));
        assert!(rules.len() < MAX_RULES_BYTES + 128);

        let _ = fs::remove_dir_all(&dir);
    }
}
