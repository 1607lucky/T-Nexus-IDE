use std::fs;
use std::path::{Path, PathBuf};

const SKILL_DIRS: &[&str] = &[
    ".cursor/skills",
    ".agents/skills",
    ".claude/skills",
    ".codex/skills",
    ".t-nexus/skills",
];
const MAX_SKILL_DEPTH: usize = 4;
const MAX_PROJECT_WALK: usize = 5;
const SKIP_DIRS: &[&str] = &["node_modules", "target", "dist", "out", ".git", ".t-nexus"];

/// Discovers SKILL.md files and returns a prompt appendix plus names.
pub fn load_skills(workspace_root: &Path, pinned: Option<&str>) -> (String, Vec<String>) {
    let mut names = Vec::new();
    let mut sections = Vec::new();
    for dir in skill_roots(workspace_root) {
        collect_skills(&dir, &mut names, &mut sections, pinned, 0);
    }
    if sections.is_empty() {
        return (String::new(), names);
    }
    let body = sections.join("\n\n");
    let clipped = clip(&body, 8_000);
    (
        format!("\n\n<available_skills>\n{clipped}\n</available_skills>"),
        names,
    )
}

fn skill_roots(workspace_root: &Path) -> Vec<PathBuf> {
    let mut roots: Vec<PathBuf> = SKILL_DIRS
        .iter()
        .map(|rel| workspace_root.join(rel))
        .collect();
    collect_nested_skill_roots(workspace_root, 0, &mut roots);
    if let Ok(home) = std::env::var("HOME").or_else(|_| std::env::var("USERPROFILE")) {
        let home = PathBuf::from(home);
        roots.push(home.join(".t-nexus/skills"));
        roots.push(home.join(".cursor/skills"));
        roots.push(home.join(".agents/skills"));
        roots.push(home.join(".claude/skills"));
        roots.push(home.join(".codex/skills"));
    }
    roots.sort();
    roots.dedup();
    roots
}

fn collect_nested_skill_roots(dir: &Path, depth: usize, roots: &mut Vec<PathBuf>) {
    if depth > MAX_PROJECT_WALK {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.filter_map(Result::ok) {
        if !entry.file_type().is_ok_and(|t| t.is_dir()) {
            continue;
        }
        let path = entry.path();
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if SKIP_DIRS.contains(&name.as_ref()) {
            continue;
        }
        if name == ".cursor" || name == ".agents" {
            roots.push(path.join("skills"));
            continue;
        }
        if name.starts_with('.') {
            continue;
        }
        collect_nested_skill_roots(&path, depth + 1, roots);
    }
}

fn collect_skills(
    dir: &Path,
    names: &mut Vec<String>,
    sections: &mut Vec<String>,
    pinned: Option<&str>,
    depth: usize,
) {
    if depth > MAX_SKILL_DEPTH {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let mut children: Vec<(PathBuf, fs::FileType)> = entries
        .filter_map(Result::ok)
        .filter_map(|e| e.file_type().ok().map(|ft| (e.path(), ft)))
        .collect();
    children.sort_by(|a, b| a.0.cmp(&b.0));
    for (child, ft) in children {
        if ft.is_dir() {
            let skill_file = child.join("SKILL.md");
            if skill_file.is_file() {
                push_skill(&skill_file, names, sections, pinned);
            } else {
                collect_skills(&child, names, sections, pinned, depth + 1);
            }
            continue;
        }
        if ft.is_file() && child.file_name().and_then(|n| n.to_str()) == Some("SKILL.md") {
            push_skill(&child, names, sections, pinned);
        }
    }
}

fn push_skill(
    skill_file: &Path,
    names: &mut Vec<String>,
    sections: &mut Vec<String>,
    pinned: Option<&str>,
) {
    let Ok(content) = fs::read_to_string(skill_file) else {
        return;
    };
    let name = skill_file
        .parent()
        .and_then(|p| p.file_name())
        .and_then(|n| n.to_str())
        .unwrap_or("skill")
        .to_string();
    if names.iter().any(|n| n == &name) {
        return;
    }
    names.push(name.clone());
    if pinned.is_some_and(|p| p != name) {
        return;
    }
    sections.push(format!("### Skill: {name}\n{}", content.trim()));
}

fn clip(text: &str, max: usize) -> String {
    if text.len() <= max {
        return text.to_string();
    }
    let mut end = max;
    while !text.is_char_boundary(end) {
        end -= 1;
    }
    format!("{}... [skills truncated]", &text[..end])
}

#[cfg(test)]
mod tests {
    use super::load_skills;
    use std::fs;

    #[test]
    fn finds_nested_skill_md() {
        let dir = std::env::temp_dir().join(format!("tnexus-skills-{}", std::process::id()));
        let skill = dir.join(".cursor/skills/shipping/deploy-staging");
        fs::create_dir_all(&skill).unwrap();
        fs::write(skill.join("SKILL.md"), "# Deploy\nShip it.").unwrap();
        let nested = dir.join("apps/web/.cursor/skills/deploy-web");
        fs::create_dir_all(&nested).unwrap();
        fs::write(nested.join("SKILL.md"), "# Web\nDeploy web.").unwrap();
        let (_body, names) = load_skills(&dir, None);
        let _ = fs::remove_dir_all(&dir);
        assert!(names.iter().any(|n| n == "deploy-staging"));
        assert!(names.iter().any(|n| n == "deploy-web"));
    }
}
