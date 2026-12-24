use std::collections::HashSet;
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
const MAX_INDEX_BYTES: usize = 4_000;
const MAX_SKILL_BODY_BYTES: usize = 12_000;
const MAX_DESC_CHARS: usize = 160;
const SKIP_DIRS: &[&str] = &["node_modules", "target", "dist", "out", ".git", ".t-nexus"];

struct SkillEntry {
    name: String,
    description: String,
    path: PathBuf,
}

/// Discovers SKILL.md files and returns a compact prompt index (or full body when pinned) plus names.
pub fn load_skills(workspace_root: &Path, pinned: Option<&str>) -> (String, Vec<String>) {
    let entries = discover_skills(workspace_root);
    let names: Vec<String> = entries.iter().map(|e| e.name.clone()).collect();

    if let Some(target) = pinned {
        if let Some(entry) = entries.iter().find(|e| e.name == target) {
            if let Ok(content) = fs::read_to_string(&entry.path) {
                let body = clip(content.trim(), MAX_SKILL_BODY_BYTES);
                return (
                    format!(
                        "\n\n<pinned_skill name=\"{}\">\n{body}\n</pinned_skill>",
                        entry.name
                    ),
                    names,
                );
            }
        }
        return (String::new(), names);
    }

    if entries.is_empty() {
        return (String::new(), names);
    }

    let lines: Vec<String> = entries
        .iter()
        .map(|e| {
            if e.description.is_empty() {
                format!("- {}", e.name)
            } else {
                format!("- {}: {}", e.name, e.description)
            }
        })
        .collect();
    let header = "The following skills are installed. Only call `read_skill` with a skill's name when the user's request clearly matches its description; do not proactively invoke unrelated skills.\n";
    let body = clip(&format!("{header}{}", lines.join("\n")), MAX_INDEX_BYTES);
    (
        format!("\n\n<available_skills>\n{body}\n</available_skills>"),
        names,
    )
}

/// Reads the full instructions of one installed skill on demand.
pub fn read_skill_by_name(workspace_root: &Path, name: &str) -> String {
    let target = name.trim();
    if target.is_empty() {
        return "Skill name is required.".to_string();
    }
    let entries = discover_skills(workspace_root);
    if let Some(entry) = entries.iter().find(|e| e.name.eq_ignore_ascii_case(target)) {
        return match fs::read_to_string(&entry.path) {
            Ok(content) => format!(
                "### Skill: {}\n{}",
                entry.name,
                clip(content.trim(), MAX_SKILL_BODY_BYTES)
            ),
            Err(err) => format!("Failed to read skill `{}`: {err}", entry.name),
        };
    }
    if entries.is_empty() {
        "No skills are installed.".to_string()
    } else {
        let available: Vec<&str> = entries.iter().map(|e| e.name.as_str()).collect();
        format!(
            "Skill `{target}` not found. Available skills: {}",
            available.join(", ")
        )
    }
}

fn discover_skills(workspace_root: &Path) -> Vec<SkillEntry> {
    let disabled = load_disabled_skills();
    let mut entries = Vec::new();
    for dir in skill_roots(workspace_root) {
        collect_skills(&dir, &mut entries, 0);
    }
    entries.retain(|e| !disabled.contains(&e.name));
    entries
}

fn load_disabled_skills() -> HashSet<String> {
    let Ok(home) = std::env::var("HOME").or_else(|_| std::env::var("USERPROFILE")) else {
        return HashSet::new();
    };
    let path = PathBuf::from(home).join(".t-nexus/skills-state.json");
    let Ok(raw) = fs::read_to_string(path) else {
        return HashSet::new();
    };
    let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw) else {
        return HashSet::new();
    };
    val.get("disabled")
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|v| v.as_str().map(str::to_string))
                .collect()
        })
        .unwrap_or_default()
}

fn skill_roots(workspace_root: &Path) -> Vec<PathBuf> {
    let mut local: Vec<PathBuf> = SKILL_DIRS
        .iter()
        .map(|rel| workspace_root.join(rel))
        .collect();
    collect_nested_skill_roots(workspace_root, 0, &mut local);
    local.sort();
    local.dedup();

    let mut global = Vec::new();
    if let Ok(home) = std::env::var("HOME").or_else(|_| std::env::var("USERPROFILE")) {
        let home = PathBuf::from(home);
        global.push(home.join(".t-nexus/skills"));
        global.push(home.join(".cursor/skills"));
        global.push(home.join(".agents/skills"));
        global.push(home.join(".claude/skills"));
        global.push(home.join(".codex/skills"));
    }
    for dir in global {
        if !local.contains(&dir) {
            local.push(dir);
        }
    }
    local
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

fn collect_skills(dir: &Path, out: &mut Vec<SkillEntry>, depth: usize) {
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
                push_skill(&skill_file, out);
            } else {
                collect_skills(&child, out, depth + 1);
            }
            continue;
        }
        if ft.is_file() && child.file_name().and_then(|n| n.to_str()) == Some("SKILL.md") {
            push_skill(&child, out);
        }
    }
}

fn push_skill(skill_file: &Path, out: &mut Vec<SkillEntry>) {
    let Ok(content) = fs::read_to_string(skill_file) else {
        return;
    };
    let name = skill_file
        .parent()
        .and_then(|p| p.file_name())
        .and_then(|n| n.to_str())
        .unwrap_or("skill")
        .to_string();
    if out.iter().any(|e| e.name == name) {
        return;
    }
    let description = extract_description(&content);
    out.push(SkillEntry {
        name,
        description,
        path: skill_file.to_path_buf(),
    });
}

fn extract_description(content: &str) -> String {
    let trimmed = content.trim();
    if let Some(rest) = trimmed.strip_prefix("---") {
        if let Some(end) = rest.find("\n---") {
            let front = &rest[..end];
            if let Some(desc) = parse_frontmatter_description(front) {
                return truncate_chars(&desc, MAX_DESC_CHARS);
            }
            let body = rest[end + 4..].trim();
            return first_summary_line(body);
        }
    }
    first_summary_line(trimmed)
}

fn parse_frontmatter_description(front: &str) -> Option<String> {
    let mut lines = front.lines().peekable();
    while let Some(line) = lines.next() {
        let t = line.trim();
        let Some(rest) = t.strip_prefix("description:") else {
            continue;
        };
        let val = rest.trim();
        if matches!(val, "|" | ">" | "|-" | ">-") {
            let mut parts = Vec::new();
            while let Some(next) = lines.peek() {
                if !next.starts_with(' ') && !next.starts_with('\t') && !next.trim().is_empty() {
                    break;
                }
                let text = lines.next().unwrap_or("").trim();
                if !text.is_empty() {
                    parts.push(text);
                }
            }
            let joined = parts.join(" ");
            if !joined.is_empty() {
                return Some(joined);
            }
        } else {
            let unquoted = val.trim_matches('"').trim_matches('\'').trim();
            if !unquoted.is_empty() {
                return Some(unquoted.to_string());
            }
        }
    }
    None
}

fn first_summary_line(body: &str) -> String {
    for line in body.lines() {
        let t = line.trim();
        if t.is_empty() || t.starts_with('#') || t.starts_with("```") {
            continue;
        }
        return truncate_chars(t, MAX_DESC_CHARS);
    }
    String::new()
}

fn truncate_chars(text: &str, max_chars: usize) -> String {
    let mut iter = text.chars();
    let prefix: String = iter.by_ref().take(max_chars).collect();
    if iter.next().is_some() {
        format!("{prefix}…")
    } else {
        prefix
    }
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
    use super::{load_skills, read_skill_by_name};
    use std::fs;

    #[test]
    fn lists_skill_summaries_without_injecting_full_body() {
        let dir = std::env::temp_dir().join(format!("tnexus-skills-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let skill = dir.join(".cursor/skills/shipping/deploy-staging");
        fs::create_dir_all(&skill).unwrap();
        fs::write(
            skill.join("SKILL.md"),
            "---\nname: deploy-staging\ndescription: Deploy the app to staging.\n---\n\n# Deploy\nSECRET_COMMAND_SHOULD_NOT_BE_IN_PROMPT",
        )
        .unwrap();
        let nested = dir.join("apps/web/.cursor/skills/deploy-web");
        fs::create_dir_all(&nested).unwrap();
        fs::write(nested.join("SKILL.md"), "# Web\nDeploy web frontend.").unwrap();

        let (index, names) = load_skills(&dir, None);
        assert!(names.iter().any(|n| n == "deploy-staging"));
        assert!(names.iter().any(|n| n == "deploy-web"));
        assert!(index.contains("deploy-staging: Deploy the app to staging."));
        assert!(index.contains("deploy-web: Deploy web frontend."));
        assert!(!index.contains("SECRET_COMMAND_SHOULD_NOT_BE_IN_PROMPT"));

        let full = read_skill_by_name(&dir, "deploy-staging");
        assert!(full.contains("SECRET_COMMAND_SHOULD_NOT_BE_IN_PROMPT"));

        let (pinned, _) = load_skills(&dir, Some("deploy-staging"));
        assert!(pinned.contains("SECRET_COMMAND_SHOULD_NOT_BE_IN_PROMPT"));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn loads_skills_in_unbound_workspace() {
        let base = std::env::temp_dir().join(format!("tnexus-unbound-{}", std::process::id()));
        let unbound = base.join(".t-nexus/unbound");
        let _ = fs::remove_dir_all(&base);
        let skill = unbound.join(".t-nexus/skills/unbound-demo");
        fs::create_dir_all(&skill).unwrap();
        fs::write(
            skill.join("SKILL.md"),
            "---\nname: unbound-demo\ndescription: Demo skill for unbound chat.\n---\nBody",
        )
        .unwrap();

        let (body, names) = load_skills(&unbound, None);
        assert!(names.iter().any(|n| n == "unbound-demo"));
        assert!(body.contains("<available_skills>"));
        assert!(body.contains("unbound-demo: Demo skill for unbound chat."));

        let _ = fs::remove_dir_all(&base);
    }
}
