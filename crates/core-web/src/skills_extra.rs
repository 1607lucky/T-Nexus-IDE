use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};

use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};
use serde_json::json;

use crate::paths::tnexus_home;

const MAX_SKILL_DEPTH: usize = 4;
const GLOBAL_SKILL_DIRS: &[(&str, &str)] = &[
    (".t-nexus/skills", "~/.t-nexus/skills"),
    (".cursor/skills", "~/.cursor/skills"),
    (".agents/skills", "~/.agents/skills"),
    (".claude/skills", "~/.claude/skills"),
    (".codex/skills", "~/.codex/skills"),
];

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct SkillItem {
    pub name: String,
    pub description: String,
    pub source: String,
    pub enabled: bool,
}

pub fn list_global_skills() -> Vec<SkillItem> {
    let Some(home) = user_home() else {
        return Vec::new();
    };
    list_global_skills_in(&home, &tnexus_home())
}

pub fn toggle_global_skill(name: &str, enabled: bool) -> Result<Vec<SkillItem>> {
    let Some(home) = user_home() else {
        return Ok(Vec::new());
    };
    toggle_global_skill_in(&home, &tnexus_home(), name, enabled)
}

pub fn toggle_global_skills_batch(names: &[String], enabled: bool) -> Result<Vec<SkillItem>> {
    let Some(home) = user_home() else {
        return Ok(Vec::new());
    };
    toggle_global_skills_batch_in(&home, &tnexus_home(), names, enabled)
}

fn user_home() -> Option<PathBuf> {
    std::env::var("HOME")
        .or_else(|_| std::env::var("USERPROFILE"))
        .ok()
        .map(PathBuf::from)
}

fn list_global_skills_in(home: &Path, tnexus: &Path) -> Vec<SkillItem> {
    let disabled = read_disabled_set(tnexus);
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    for (rel, label) in GLOBAL_SKILL_DIRS {
        collect_dir(&home.join(rel), label, &disabled, &mut seen, &mut out, 0);
    }
    out
}

fn toggle_global_skill_in(
    home: &Path,
    tnexus: &Path,
    name: &str,
    enabled: bool,
) -> Result<Vec<SkillItem>> {
    toggle_global_skills_batch_in(home, tnexus, &[name.to_string()], enabled)
}

fn toggle_global_skills_batch_in(
    home: &Path,
    tnexus: &Path,
    names: &[String],
    enabled: bool,
) -> Result<Vec<SkillItem>> {
    let mut disabled = read_disabled_set(tnexus);
    for name in names {
        if enabled {
            disabled.remove(name.as_str());
        } else {
            disabled.insert(name.clone());
        }
    }
    write_disabled_set(tnexus, &disabled)?;
    Ok(list_global_skills_in(home, tnexus))
}

pub(crate) fn read_disabled_set(tnexus: &Path) -> HashSet<String> {
    let Ok(raw) = fs::read_to_string(tnexus.join("skills-state.json")) else {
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

fn write_disabled_set(tnexus: &Path, disabled: &HashSet<String>) -> Result<()> {
    fs::create_dir_all(tnexus).context("create t-nexus home")?;
    let mut list: Vec<&String> = disabled.iter().collect();
    list.sort();
    let payload = serde_json::to_string_pretty(&json!({ "disabled": list }))?;
    fs::write(tnexus.join("skills-state.json"), payload).context("write skills-state.json")?;
    Ok(())
}

fn collect_dir(
    dir: &Path,
    source: &str,
    disabled: &HashSet<String>,
    seen: &mut HashSet<String>,
    out: &mut Vec<SkillItem>,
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
                push_skill(&skill_file, source, disabled, seen, out);
            } else {
                collect_dir(&child, source, disabled, seen, out, depth + 1);
            }
        } else if ft.is_file() && child.file_name().and_then(|n| n.to_str()) == Some("SKILL.md") {
            push_skill(&child, source, disabled, seen, out);
        }
    }
}

fn push_skill(
    skill_file: &Path,
    source: &str,
    disabled: &HashSet<String>,
    seen: &mut HashSet<String>,
    out: &mut Vec<SkillItem>,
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
    if !seen.insert(name.clone()) {
        return;
    }
    let enabled = !disabled.contains(&name);
    out.push(SkillItem {
        name,
        description: extract_description(&content),
        source: source.to_string(),
        enabled,
    });
}

fn extract_description(content: &str) -> String {
    let trimmed = content.trim();
    if let Some(rest) = trimmed.strip_prefix("---") {
        if let Some(end) = rest.find("\n---") {
            let front = &rest[..end];
            for line in front.lines() {
                if let Some(val) = line.trim().strip_prefix("description:") {
                    let clean = val.trim().trim_matches('"').trim_matches('\'').trim();
                    if !clean.is_empty() && !matches!(clean, "|" | ">" | "|-" | ">-") {
                        return clean.chars().take(120).collect();
                    }
                }
            }
            return first_line(rest[end + 4..].trim());
        }
    }
    first_line(trimmed)
}

fn first_line(body: &str) -> String {
    body.lines()
        .map(str::trim)
        .find(|l| !l.is_empty() && !l.starts_with('#') && !l.starts_with("```"))
        .map(|l| l.chars().take(120).collect())
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lists_and_toggles_global_skills() {
        let dir = tempfile::tempdir().expect("tempdir");
        let home = dir.path();
        let tnexus = home.join(".t-nexus");
        let apifox = home.join(".claude/skills/apifox");
        fs::create_dir_all(&apifox).unwrap();
        fs::write(
            apifox.join("SKILL.md"),
            "---\nname: apifox\ndescription: Manage Apifox projects\n---\nBody",
        )
        .unwrap();

        let items = list_global_skills_in(home, &tnexus);
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].name, "apifox");
        assert_eq!(items[0].source, "~/.claude/skills");
        assert!(items[0].enabled);

        let updated = toggle_global_skill_in(home, &tnexus, "apifox", false).unwrap();
        assert!(!updated[0].enabled);

        let reenabled = toggle_global_skill_in(home, &tnexus, "apifox", true).unwrap();
        assert!(reenabled[0].enabled);

        let other = home.join(".claude/skills/linear");
        fs::create_dir_all(&other).unwrap();
        fs::write(other.join("SKILL.md"), "---\nname: linear\n---\nLinear").unwrap();

        let batch_off = toggle_global_skills_batch_in(
            home,
            &tnexus,
            &["apifox".to_string(), "linear".to_string()],
            false,
        )
        .unwrap();
        assert_eq!(batch_off.len(), 2);
        assert!(batch_off.iter().all(|s| !s.enabled));

        let batch_on = toggle_global_skills_batch_in(
            home,
            &tnexus,
            &["apifox".to_string(), "linear".to_string()],
            true,
        )
        .unwrap();
        assert!(batch_on.iter().all(|s| s.enabled));
    }
}
