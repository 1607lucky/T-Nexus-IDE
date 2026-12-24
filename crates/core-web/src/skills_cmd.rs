use std::collections::HashSet;
use std::fs;
use std::path::Path;

use serde_json::{json, Value};

use crate::git;
use crate::paths::tnexus_home;
use crate::workspace::WorkspaceState;

pub fn slash_commands(workspace: &WorkspaceState) -> Value {
    let mut commands = vec![
        cmd("compact", "压缩当前上下文历史，释放窗口空间", "/compact"),
        cmd(
            "explain",
            "解释代码逻辑与调用链路",
            "请解释这段代码的设计与核心流程：",
        ),
        cmd("fix", "诊断并修复当前报错或异常", "请诊断并修复以下问题："),
    ];

    if workspace.primary.is_some() {
        commands.insert(
            1,
            cmd(
                "review",
                "审查当前未提交改动，排查 Bug 与遗漏测试",
                "请审查当前工作区的所有未提交改动（git diff），指出潜在 Bug、边界条件和遗漏的测试。",
            ),
        );
        commands.insert(
            2,
            cmd(
                "commit",
                "根据当前变更生成规范的 Commit 信息并提交",
                "请查看当前 git status 与 git diff，总结变更并生成符合 Conventional Commits 规范的中文提交说明。",
            ),
        );
        commands.insert(
            3,
            cmd(
                "test",
                "运行项目测试并定位修复失败项",
                "请运行当前项目的测试套件；如有失败请定位根因并修复。",
            ),
        );
    }

    let mut seen: HashSet<String> = commands
        .iter()
        .filter_map(|c| c.get("name").and_then(Value::as_str).map(ToOwned::to_owned))
        .collect();
    let disabled = crate::skills_extra::read_disabled_set(&tnexus_home());

    if let Some(root) = workspace.primary.as_deref() {
        collect_skills(
            &Path::new(root).join(".t-nexus").join("skills"),
            &disabled,
            &mut seen,
            &mut commands,
        );
    }
    for skill in crate::skills_extra::list_global_skills() {
        if !skill.enabled {
            continue;
        }
        if seen.insert(skill.name.clone()) {
            let desc = if skill.description.is_empty() {
                "自定义技能".to_string()
            } else {
                skill.description
            };
            commands.push(json!({
                "name": skill.name,
                "description": format!("[Skill] {desc}"),
                "template": format!("请严格按照 Skill `{}` 的规范执行：", skill.name)
            }));
        }
    }

    json!({
        "type": "commands/listResult",
        "payload": { "commands": commands }
    })
}

pub fn format_git_attachment(workspace: &WorkspaceState) -> Option<String> {
    let root = workspace.primary.as_deref()?;
    let snap = git::git_context_snapshot(Path::new(root))?;
    Some(format!("### [git] 当前仓库状态与 Diff\n```\n{snap}\n```"))
}

fn cmd(name: &str, description: &str, template: &str) -> Value {
    json!({ "name": name, "description": description, "template": template })
}

fn collect_skills(
    dir: &Path,
    disabled: &HashSet<String>,
    seen: &mut HashSet<String>,
    out: &mut Vec<Value>,
) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        let skill_file = path.join("SKILL.md");
        if !skill_file.is_file() {
            continue;
        }
        let fallback_name = entry.file_name().to_string_lossy().to_string();
        let raw = fs::read_to_string(&skill_file).unwrap_or_default();
        let (name, desc) = parse_skill_frontmatter(&raw, &fallback_name);
        if disabled.contains(&name) || disabled.contains(&fallback_name) {
            continue;
        }
        if seen.insert(name.clone()) {
            out.push(json!({
                "name": name,
                "description": format!("[Skill] {desc}"),
                "template": format!("请严格按照 Skill `{}` 的规范执行：", name)
            }));
        }
    }
}

fn parse_skill_frontmatter(raw: &str, fallback: &str) -> (String, String) {
    let mut name = fallback.to_string();
    let mut desc = "自定义技能".to_string();
    let trimmed = raw.trim_start();
    if let Some(rest) = trimmed.strip_prefix("---") {
        if let Some(end) = rest.find("\n---") {
            for line in rest[..end].lines() {
                if let Some(v) = line.strip_prefix("name:") {
                    let v = v.trim().trim_matches('"');
                    if !v.is_empty() {
                        name = v.to_string();
                    }
                } else if let Some(v) = line.strip_prefix("description:") {
                    let v = v.trim().trim_matches('"');
                    if !v.is_empty() {
                        desc = v.chars().take(80).collect();
                    }
                }
            }
        }
    }
    (name, desc)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_skill_frontmatter() {
        let raw = "---\nname: deploy-check\ndescription: Verify release checklist\n---\nBody";
        let (name, desc) = parse_skill_frontmatter(raw, "fallback");
        assert_eq!(name, "deploy-check");
        assert_eq!(desc, "Verify release checklist");
    }
}
