use std::path::PathBuf;

use tnexus_protocol::{AgentRunParams, ChatMessage, ChatRole};

use crate::prompts::{
    AGENT_SYSTEM_PROMPT, ASK_MODE_SYSTEM_PROMPT, DEBUG_MODE_SYSTEM_PROMPT, MANUAL_MODE_NOTE,
    PLAN_MODE_SYSTEM_PROMPT,
};
use crate::rules::{format_multi_root_note, load_workspace_rules};
use crate::skills::load_skills;
use crate::steer::SteerRegistry;

pub fn resolve_workspace_roots(params: &AgentRunParams) -> Vec<PathBuf> {
    let mut roots: Vec<PathBuf> = params
        .workspace_roots
        .iter()
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from)
        .collect();
    if roots.is_empty() {
        roots.push(PathBuf::from(&params.workspace_root));
    }
    roots
}

pub fn build_initial_history(roots: &[PathBuf], params: &AgentRunParams) -> Vec<ChatMessage> {
    let base = if params.ask_only {
        ASK_MODE_SYSTEM_PROMPT
    } else if params.plan_only {
        PLAN_MODE_SYSTEM_PROMPT
    } else if params.debug_mode {
        DEBUG_MODE_SYSTEM_PROMPT
    } else {
        AGENT_SYSTEM_PROMPT
    };
    let rules_suffix = load_workspace_rules(&roots[0]);
    let (skills, _) = load_skills(&roots[0], params.pinned_skill.as_deref());
    let multi_note = format_multi_root_note(roots);
    let env_note = runtime_env_note(&roots[0]);
    let custom = params
        .custom_prompt
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .map(|s| format!("\n\n<custom_mode>\n{s}\n</custom_mode>"))
        .unwrap_or_default();
    let manual = if params.manual_mode {
        MANUAL_MODE_NOTE
    } else {
        ""
    };
    let mut history = Vec::with_capacity(params.messages.len() + 1);
    history.push(ChatMessage {
        role: ChatRole::System,
        content: format!("{base}{env_note}{multi_note}{rules_suffix}{skills}{custom}{manual}"),
        tool_call_id: None,
        tool_calls: None,
        images: None,
        reasoning_content: None,
    });
    history.extend(params.messages.clone());
    history
}

pub fn inject_steers(steers: &SteerRegistry, request_id: &str, history: &mut Vec<ChatMessage>) {
    for msg in steers.drain(request_id) {
        history.push(ChatMessage {
            role: ChatRole::User,
            content: format!("[Follow-up while running]\n{msg}"),
            tool_call_id: None,
            tool_calls: None,
            images: None,
            reasoning_content: None,
        });
    }
}

pub(crate) fn runtime_env_note(root: &std::path::Path) -> String {
    let date = current_utc_date();
    if crate::sandbox::is_unbound_workspace(root) {
        return format!(
            "\n\n<environment>\nos: {}\ndate: {}\nworkspace: none (unbound)\n</environment>",
            std::env::consts::OS,
            date
        );
    }
    let branch = read_git_branch(root).unwrap_or_else(|| "none".to_string());
    let mut stacks = Vec::new();
    for (file, label) in [
        ("Cargo.toml", "Rust"),
        ("package.json", "Node/TS"),
        ("pyproject.toml", "Python"),
        ("go.mod", "Go"),
    ] {
        if root.join(file).is_file() {
            stacks.push(label);
        }
    }
    let stack = if stacks.is_empty() {
        "general".to_string()
    } else {
        stacks.join(", ")
    };
    let top_entries = top_level_snapshot(root);
    let tree_line = if top_entries.is_empty() {
        String::new()
    } else {
        format!("\ntop_level: {}", top_entries.join(", "))
    };
    format!(
        "\n\n<environment>\nos: {}\ndate: {}\nworkspace: {}\ngit_branch: {}\nstack: {}{}\n</environment>",
        std::env::consts::OS,
        date,
        root.display(),
        branch,
        stack,
        tree_line
    )
}

fn current_utc_date() -> String {
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    format_utc_date(secs)
}

fn format_utc_date(unix_secs: u64) -> String {
    // Civil date from Unix days (Howard Hinnant algorithm).
    let z = (unix_secs / 86_400) as i64 + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097) as u64;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146_096) / 365;
    let y = yoe as i64 + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = y + i64::from(m <= 2);
    format!("{year:04}-{m:02}-{d:02}")
}

fn top_level_snapshot(root: &std::path::Path) -> Vec<String> {
    const SKIP: &[&str] = &[
        ".git",
        ".t-nexus",
        "node_modules",
        "target",
        "dist",
        ".next",
        "build",
        "out",
    ];
    let Ok(entries) = std::fs::read_dir(root) else {
        return Vec::new();
    };
    let mut items: Vec<String> = entries
        .flatten()
        .filter_map(|e| {
            let name = e.file_name().to_string_lossy().to_string();
            if SKIP.contains(&name.as_str()) {
                return None;
            }
            let is_dir = e.file_type().map(|t| t.is_dir()).unwrap_or(false);
            Some(if is_dir { format!("{name}/") } else { name })
        })
        .collect();
    items.sort();
    if items.len() > 30 {
        let more = items.len() - 30;
        items.truncate(30);
        items.push(format!("...(+{more})"));
    }
    items
}

fn read_git_branch(root: &std::path::Path) -> Option<String> {
    let dot_git = root.join(".git");
    let head_path = if dot_git.is_dir() {
        dot_git.join("HEAD")
    } else if dot_git.is_file() {
        let ptr = std::fs::read_to_string(&dot_git).ok()?;
        let gitdir = ptr.trim().strip_prefix("gitdir:")?.trim();
        let dir = std::path::Path::new(gitdir);
        if dir.is_absolute() {
            dir.join("HEAD")
        } else {
            root.join(dir).join("HEAD")
        }
    } else {
        return None;
    };
    let head = std::fs::read_to_string(head_path).ok()?;
    let trimmed = head.trim();
    Some(
        trimmed
            .strip_prefix("ref: refs/heads/")
            .unwrap_or(trimmed)
            .to_string(),
    )
}
