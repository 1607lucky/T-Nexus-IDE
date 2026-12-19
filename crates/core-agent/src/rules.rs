use std::fs;
use std::path::{Path, PathBuf};

const MAX_RULES_BYTES: usize = 12_000;

/// Loads global `~/.t-nexus/` memories/rules plus optional project-level `AGENTS.md`, `CLAUDE.md`,
/// `.t-nexus/rules/*.md`, `.t-nexus/memories.md`, and `.cursor/rules/*.mdc`, bounded to `MAX_RULES_BYTES`.
pub fn load_workspace_rules(workspace_root: &Path) -> String {
    let mut files: Vec<PathBuf> = Vec::new();
    if let Some(global) = global_tnexus_dir() {
        let global_mem = global.join("memories.md");
        if global_mem.is_file() {
            files.push(global_mem);
        }
        collect_dir_rules(&global.join("rules"), &["md", "txt"], &mut files);
    }
    for root_file in ["AGENTS.md", "CLAUDE.md", ".t-nexus/memories.md"] {
        let p = workspace_root.join(root_file);
        if p.is_file() {
            files.push(p);
        }
    }

    collect_dir_rules(
        &workspace_root.join(".t-nexus/rules"),
        &["md", "txt"],
        &mut files,
    );
    collect_dir_rules(
        &workspace_root.join(".cursor/rules"),
        &["mdc", "md"],
        &mut files,
    );

    if files.is_empty() {
        return String::new();
    }

    let mut sections = Vec::new();
    for path in files {
        let Ok(content) = fs::read_to_string(&path) else {
            continue;
        };
        let trimmed = content.trim();
        if trimmed.is_empty() {
            continue;
        }
        let rel = path
            .strip_prefix(workspace_root)
            .unwrap_or(&path)
            .to_string_lossy();
        sections.push(format!("### Rule: {rel}\n{trimmed}"));
    }

    if sections.is_empty() {
        return String::new();
    }

    let mut combined = format!(
        "\n\n<workspace_rules>\n{}\n</workspace_rules>",
        sections.join("\n\n")
    );
    if combined.len() > MAX_RULES_BYTES {
        let mut end = MAX_RULES_BYTES;
        while !combined.is_char_boundary(end) {
            end -= 1;
        }
        combined.truncate(end);
        combined.push_str("\n... [rules truncated]\n</workspace_rules>");
    }
    combined
}

/// Formats a concise multi-root workspace directory listing for the Agent system prompt.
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

fn global_tnexus_dir() -> Option<PathBuf> {
    std::env::var("HOME")
        .or_else(|_| std::env::var("USERPROFILE"))
        .ok()
        .map(|h| PathBuf::from(h).join(".t-nexus"))
}

fn collect_dir_rules(dir: &Path, exts: &[&str], out: &mut Vec<PathBuf>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let mut matched: Vec<PathBuf> = entries
        .filter_map(Result::ok)
        .map(|e| e.path())
        .filter(|p| {
            p.is_file()
                && p.extension()
                    .and_then(|e| e.to_str())
                    .is_some_and(|ext| exts.contains(&ext))
        })
        .collect();
    matched.sort();
    out.extend(matched);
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
