use std::fs;
use std::path::Path;

use serde_json::{json, Value};

use crate::files;
use crate::settings::{load_settings, save_model, save_permission_mode};
use crate::workspace::WorkspaceState;

pub async fn resolve_payload_workspace(
    state: &crate::host::HostState,
    payload: &Value,
) -> WorkspaceState {
    if let Some(raw) = payload.get("targetPath") {
        let target = raw.as_str().map(str::trim).unwrap_or("");
        if target.is_empty() {
            return WorkspaceState::default();
        }
        return crate::workspace::open_workspace(Path::new(target)).unwrap_or_default();
    }
    state.workspace.lock().await.clone()
}

pub fn models_message() -> Value {
    let settings = load_settings();
    let resolved = crate::model_meta::effective_context_window(&settings);
    let model_max = crate::model_meta::model_max_context_window(&settings);
    let models = crate::model_meta::effective_models(&settings);
    json!({
        "type": "config/models",
        "payload": {
            "activeModel": settings.model,
            "models": models,
            "language": settings.language,
            "permissionMode": settings.permission_mode,
            "contextWindowTokens": resolved.tokens,
            "contextWindowSource": resolved.source.as_str(),
            "modelMaxContextWindow": model_max.tokens
        }
    })
}

pub fn set_context_window(payload: &Value) -> anyhow::Result<Vec<Value>> {
    let tokens = payload.get("tokens").and_then(Value::as_u64);
    crate::settings::save_context_window(tokens)?;
    Ok(vec![models_message()])
}

pub fn set_model(payload: &Value) -> anyhow::Result<Vec<Value>> {
    if let Some(model) = payload.get("model").and_then(|v| v.as_str()) {
        save_model(model)?;
    }
    Ok(vec![models_message()])
}

pub fn set_permission_mode(payload: &Value) -> anyhow::Result<Vec<Value>> {
    if let Some(mode) = payload.get("mode").and_then(|v| v.as_str()) {
        save_permission_mode(mode)?;
    }
    Ok(vec![models_message()])
}

pub fn candidate_roots(workspace: &WorkspaceState) -> Vec<String> {
    let mut roots = Vec::new();
    if let Some(primary) = &workspace.primary {
        roots.push(primary.clone());
    }
    for root in &workspace.roots {
        if !roots.contains(root) {
            roots.push(root.clone());
        }
    }
    roots
}

pub async fn diff_checkpoint(
    state: &crate::host::HostState,
    payload: &Value,
) -> anyhow::Result<Vec<Value>> {
    let workspace = resolve_payload_workspace(state, payload).await;
    let roots = candidate_roots(&workspace);
    if roots.is_empty() {
        return Ok(vec![]);
    }
    let checkpoint_id = payload
        .get("checkpointId")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let file_path = payload
        .get("filePath")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let daemon = state.daemon().await?;
    let mut orig = json!({ "existed": false, "content": "" });
    for root in &roots {
        if let Ok(found) = daemon
            .request(
                "checkpoint/original",
                json!({
                    "workspace_root": root,
                    "checkpoint_id": checkpoint_id,
                    "file_path": file_path
                }),
            )
            .await
        {
            orig = found;
            break;
        }
    }
    let original = orig.get("content").and_then(|v| v.as_str()).unwrap_or("");
    let modified = files::read_workspace_file(&workspace, file_path).unwrap_or_default();
    Ok(vec![json!({
        "type": "checkpoint/diffResult",
        "payload": {
            "checkpointId": checkpoint_id,
            "filePath": file_path,
            "original": original,
            "modified": modified
        }
    })])
}

pub async fn compact_chat(
    state: &crate::host::HostState,
    payload: &Value,
) -> anyhow::Result<Vec<Value>> {
    let settings = load_settings();
    let daemon = state.daemon().await?;
    let res = daemon
        .request(
            "chat/compact",
            json!({
                "messages": payload.get("messages").cloned().unwrap_or(json!([])),
                "config": crate::settings::llm_config(&settings)
            }),
        )
        .await?;
    let summary = res
        .get("summary")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    Ok(vec![json!({
        "type": "chat/compactResult",
        "payload": { "summary": summary }
    })])
}

pub async fn read_workspace_image(
    state: &crate::host::HostState,
    payload: &Value,
) -> anyhow::Result<Vec<Value>> {
    let file_path = payload
        .get("filePath")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    if file_path.is_empty() {
        return Ok(vec![]);
    }
    let workspace = resolve_payload_workspace(state, payload).await;
    match files::read_image_data_url(&workspace, file_path) {
        Some(data_url) => Ok(vec![json!({
            "type": "ui/generatedImage",
            "payload": { "filePath": file_path, "dataUrl": data_url }
        })]),
        None => Ok(vec![]),
    }
}

const SKIP_DIRS: &[&str] = &[
    ".git",
    "node_modules",
    "target",
    "dist",
    ".t-nexus",
    ".next",
    "build",
    "out",
    "__pycache__",
];
const MAX_SCAN: usize = 2000;
const MAX_RESULTS: usize = 40;
const MAX_FILE_CHARS: usize = 32_000;
const MAX_TOTAL_CHARS: usize = 64_000;

pub fn collect_workspace_files(workspace: &WorkspaceState, query: &str) -> Vec<String> {
    let Some(primary) = workspace.primary.as_deref() else {
        return Vec::new();
    };
    let root = Path::new(primary);
    let mut all = Vec::new();
    walk_dir(root, root, &mut all);

    let needle = query.trim().to_lowercase();
    let mut matched: Vec<String> = all
        .into_iter()
        .filter(|path| needle.is_empty() || path.to_lowercase().contains(&needle))
        .collect();
    matched.sort_by(|a, b| {
        let a_base = a.rsplit('/').next().unwrap_or(a).to_lowercase();
        let b_base = b.rsplit('/').next().unwrap_or(b).to_lowercase();
        let a_starts = !needle.is_empty() && a_base.starts_with(&needle);
        let b_starts = !needle.is_empty() && b_base.starts_with(&needle);
        b_starts
            .cmp(&a_starts)
            .then(a.len().cmp(&b.len()))
            .then(a.cmp(b))
    });
    if (needle.is_empty() || "git".contains(&needle)) && root.join(".git").exists() {
        matched.insert(0, "git".to_string());
    }
    matched.truncate(MAX_RESULTS);
    matched
}

fn walk_dir(root: &Path, dir: &Path, out: &mut Vec<String>) {
    if out.len() >= MAX_SCAN {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        if out.len() >= MAX_SCAN {
            break;
        }
        let name = entry.file_name().to_string_lossy().to_string();
        let path = entry.path();
        let Ok(meta) = entry.metadata() else {
            continue;
        };
        if meta.is_dir() {
            if SKIP_DIRS.contains(&name.as_str()) {
                continue;
            }
            if let Ok(rel) = path.strip_prefix(root) {
                out.push(format!("{}/", rel.display()));
            }
            walk_dir(root, &path, out);
        } else if let Ok(rel) = path.strip_prefix(root) {
            out.push(rel.display().to_string());
        }
    }
}

pub fn prepare_unbound_messages(raw: Value) -> Value {
    let mut out = vec![json!({
        "role": "system",
        "content": "当前会话未绑定任何本地项目或工作空间。你可以正常对话，也可在符合用户需求时调用已安装的全局 Skill 与 MCP 工具；如果用户询问当前有哪些项目或文件，请直接如实说明当前未绑定任何本地项目并提示用户先打开/绑定项目，不要主动调用 run_command 去探测本机环境变量、安装目录或第三方 CLI/云端账号。仅当用户明确要求执行具体的本机操作或终端命令（例如查看系统信息、安装/卸载软件、运行某条命令）时，才调用 run_command 发起请求。文件读写/搜索工具仅限空的工作目录 ~/.t-nexus/unbound，不能直接访问用户的本地项目文件；不要虚构已执行的操作。"
    })];
    if let Some(items) = raw.as_array() {
        for item in items {
            let role = item.get("role").and_then(Value::as_str).unwrap_or("");
            if role == "system" || role.is_empty() {
                continue;
            }
            let content = item.get("content").and_then(Value::as_str).unwrap_or("");
            let has_tools = item
                .get("tool_calls")
                .and_then(Value::as_array)
                .is_some_and(|calls| !calls.is_empty());
            if role == "assistant" && content.trim().is_empty() && !has_tools {
                continue;
            }
            out.push(item.clone());
        }
    }
    Value::Array(out)
}

pub fn inject_attachments(
    workspace: &WorkspaceState,
    mut messages: Value,
    attachments: Option<&Value>,
) -> Value {
    let Some(items) = attachments.and_then(Value::as_array) else {
        return messages;
    };
    if items.is_empty() {
        return messages;
    }
    let mut blocks = Vec::new();
    let mut total_chars = 0usize;
    for item in items {
        if total_chars >= MAX_TOTAL_CHARS {
            break;
        }
        let Some(block) = format_attachment(workspace, item) else {
            continue;
        };
        total_chars += block.len();
        blocks.push(block);
    }
    if blocks.is_empty() {
        return messages;
    }
    let prefix = format!(
        "<attached_context>\n{}\n</attached_context>\n\n",
        blocks.join("\n\n")
    );
    if let Some(arr) = messages.as_array_mut() {
        if let Some(last_user) = arr
            .iter_mut()
            .rev()
            .find(|m| m.get("role").and_then(Value::as_str) == Some("user"))
        {
            let existing = last_user
                .get("content")
                .and_then(Value::as_str)
                .unwrap_or("");
            last_user["content"] = json!(format!("{prefix}{existing}"));
        }
    }
    messages
}

fn format_attachment(workspace: &WorkspaceState, item: &Value) -> Option<String> {
    let kind = item.get("kind").and_then(Value::as_str).unwrap_or("file");
    let path = item.get("filePath").and_then(Value::as_str).unwrap_or("");
    if let Some(inline) = item
        .get("content")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
    {
        let body: String = inline.chars().take(MAX_FILE_CHARS).collect();
        return Some(format!("### [{kind}] {path}\n```\n{body}\n```"));
    }
    if path == "git" || kind == "git" {
        return crate::skills_cmd::format_git_attachment(workspace);
    }
    match kind {
        "file" if !path.is_empty() => {
            let content = files::read_workspace_file(workspace, path).ok()?;
            let body: String = content.chars().take(MAX_FILE_CHARS).collect();
            Some(format!("### File: {path}\n```\n{body}\n```"))
        }
        "folder" if !path.is_empty() => {
            let clean = path.trim_end_matches('/');
            let entries = files::list_workspace(workspace, clean).ok()?;
            let listing: Vec<String> = entries
                .into_iter()
                .take(80)
                .map(|e| {
                    if e.is_dir {
                        format!("{}/", e.path)
                    } else {
                        e.path
                    }
                })
                .collect();
            Some(format!("### Folder: {path}\n{}", listing.join("\n")))
        }
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn collects_nested_files_and_skips_ignored_dirs() {
        let dir = tempdir().expect("tempdir");
        fs::create_dir_all(dir.path().join("src/components")).expect("mkdir");
        fs::create_dir_all(dir.path().join("node_modules/pkg")).expect("mkdir");
        fs::write(dir.path().join("src/components/App.tsx"), "export {};").expect("write");
        fs::write(dir.path().join("node_modules/pkg/index.js"), "").expect("write");

        let ws = WorkspaceState {
            roots: vec![dir.path().display().to_string()],
            primary: Some(dir.path().display().to_string()),
            workspace_file: None,
            open_file: None,
        };
        let hits = collect_workspace_files(&ws, "app.tsx");
        assert_eq!(hits, vec!["src/components/App.tsx"]);
    }

    #[test]
    fn injects_file_attachment_into_last_user_message() {
        let dir = tempdir().expect("tempdir");
        let root = dir.path().canonicalize().expect("canon");
        fs::write(root.join("hello.rs"), "fn main() {}").expect("write");
        let ws = WorkspaceState {
            roots: vec![root.display().to_string()],
            primary: Some(root.display().to_string()),
            workspace_file: None,
            open_file: None,
        };
        let msgs = json!([{ "role": "user", "content": "explain" }]);
        let atts = json!([{ "kind": "file", "filePath": "hello.rs" }]);
        let out = inject_attachments(&ws, msgs, Some(&atts));
        let content = out[0]["content"].as_str().unwrap_or("");
        assert!(content.contains("fn main() {}"));
        assert!(content.ends_with("explain"));
    }
}
