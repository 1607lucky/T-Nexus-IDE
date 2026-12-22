use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};

use anyhow::{bail, Context, Result};
use serde::{Deserialize, Serialize};

use crate::paths::{canonicalize_existing, reject_dotdot};

fn next_tmp_seq() -> u64 {
    static SEQ: AtomicU64 = AtomicU64::new(0);
    SEQ.fetch_add(1, Ordering::Relaxed)
}

pub fn save_workspace_in(dir: &Path, state: &WorkspaceState) -> Result<()> {
    fs::create_dir_all(dir).context("create workspace state dir")?;
    let dest = dir.join("web-workspace.json");
    let tmp = dir.join(format!(
        ".web-workspace.{}.{}.tmp",
        std::process::id(),
        next_tmp_seq()
    ));
    let body = format!("{}\n", serde_json::to_string_pretty(state)?);
    fs::write(&tmp, body).context("write web-workspace.json tmp")?;
    fs::rename(&tmp, &dest).context("replace web-workspace.json")
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct WorkspaceState {
    pub roots: Vec<String>,
    pub primary: Option<String>,
    pub workspace_file: Option<String>,
    pub open_file: Option<String>,
}

#[derive(Debug, Deserialize)]
struct CodeWorkspace {
    folders: Vec<CodeFolder>,
}

#[derive(Debug, Deserialize)]
struct CodeFolder {
    path: String,
    name: Option<String>,
}

pub fn create_workspace(parent: &Path, name: &str) -> Result<WorkspaceState> {
    let name = name.trim();
    if name.is_empty() || name.contains('/') || name.contains('\\') || name == "." || name == ".." {
        bail!("invalid workspace name");
    }
    reject_dotdot(&parent.to_string_lossy())?;
    let parent = canonicalize_existing(parent)?;
    if !parent.is_dir() {
        bail!("parent is not a directory");
    }
    let root = parent.join(name);
    if root.exists() {
        bail!("workspace already exists: {}", root.display());
    }
    fs::create_dir_all(&root).context("create workspace folder")?;
    let workspace_file = root.join(format!("{name}.code-workspace"));
    let body = serde_json::json!({
        "folders": [{ "name": name, "path": "." }],
        "settings": {}
    });
    fs::write(&workspace_file, format!("{body}\n")).context("write .code-workspace")?;
    Ok(WorkspaceState {
        roots: vec![root.display().to_string()],
        primary: Some(root.display().to_string()),
        workspace_file: Some(workspace_file.display().to_string()),
        open_file: None,
    })
}

pub fn open_workspace(path: &Path) -> Result<WorkspaceState> {
    reject_dotdot(&path.to_string_lossy())?;
    let path = canonicalize_existing(path)?;
    if path.is_file() && is_code_workspace(&path) {
        return open_code_workspace(&path);
    }
    if path.is_dir() {
        return Ok(folder_state(&path, None));
    }
    bail!("open a folder or a .code-workspace file");
}

/// Returns the display name and path of every root inside a target:
/// for a `.code-workspace` that is its folders, for a plain folder the
/// folder itself. Powers the workspace → projects breakdown in the UI.
pub fn workspace_roots(path: &Path) -> Result<Vec<(String, String)>> {
    reject_dotdot(&path.to_string_lossy())?;
    let canon = canonicalize_existing(path)?;
    if canon.is_file() && is_code_workspace(&canon) {
        let state = open_code_workspace(&canon)?;
        let mut out = Vec::new();
        for root in &state.roots {
            let name = std::path::Path::new(root)
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or(root)
                .to_string();
            out.push((name, root.clone()));
        }
        return Ok(out);
    }
    if canon.is_dir() {
        let name = canon
            .file_name()
            .and_then(|n| n.to_str())
            .map(ToOwned::to_owned)
            .unwrap_or_else(|| canon.display().to_string());
        return Ok(vec![(name, canon.display().to_string())]);
    }
    bail!("not a folder or workspace file: {}", canon.display());
}

pub fn open_file(path: &Path, current: &WorkspaceState) -> Result<WorkspaceState> {
    reject_dotdot(&path.to_string_lossy())?;
    let path = canonicalize_existing(path)?;
    if !path.is_file() {
        bail!("not a file: {}", path.display());
    }
    if is_code_workspace(&path) {
        return open_code_workspace(&path);
    }
    let parent = path
        .parent()
        .context("file has no parent directory")?
        .to_path_buf();
    let mut state = if current.roots.iter().any(|root| path.starts_with(root)) {
        current.clone()
    } else {
        folder_state(&parent, None)
    };
    state.open_file = Some(path.display().to_string());
    Ok(state)
}

fn open_code_workspace(path: &Path) -> Result<WorkspaceState> {
    let raw = fs::read_to_string(path).context("read .code-workspace")?;
    let parsed: CodeWorkspace = serde_json::from_str(&raw).context("parse .code-workspace")?;
    if parsed.folders.is_empty() {
        bail!(".code-workspace has no folders");
    }
    let base = path.parent().context("workspace file has no parent")?;
    let mut roots = Vec::new();
    for folder in parsed.folders {
        let resolved = if Path::new(&folder.path).is_absolute() {
            PathBuf::from(&folder.path)
        } else {
            base.join(&folder.path)
        };
        let canon = canonicalize_existing(&resolved)?;
        if !canon.is_dir() {
            bail!("workspace folder is not a directory: {}", canon.display());
        }
        roots.push(canon.display().to_string());
        let _ = folder.name;
    }
    Ok(WorkspaceState {
        primary: roots.first().cloned(),
        roots,
        workspace_file: Some(path.display().to_string()),
        open_file: None,
    })
}

fn folder_state(path: &Path, workspace_file: Option<String>) -> WorkspaceState {
    let root = path.display().to_string();
    WorkspaceState {
        roots: vec![root.clone()],
        primary: Some(root),
        workspace_file,
        open_file: None,
    }
}

fn is_code_workspace(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| ext.eq_ignore_ascii_case("code-workspace"))
}

/// Adds a folder to the current workspace. With a `.code-workspace` file the
/// folder entry is appended there; otherwise the root is added in-memory and
/// persisted through the normal workspace-state recording.
pub fn add_folder(state: &WorkspaceState, path: &Path) -> Result<WorkspaceState> {
    if state.roots.is_empty() {
        bail!("没有打开的工作区，请先绑定项目或工作空间");
    }
    reject_dotdot(&path.to_string_lossy())?;
    let canon = canonicalize_existing(path)?;
    if !canon.is_dir() {
        bail!("只能添加文件夹: {}", canon.display());
    }
    let root_str = canon.display().to_string();
    if state.roots.iter().any(|root| root == &root_str) {
        bail!("该文件夹已在工作区中: {}", canon.display());
    }
    for root in &state.roots {
        let existing = Path::new(root);
        if canon.starts_with(existing) || existing.starts_with(&canon) {
            bail!("文件夹与现有根目录重叠: {}", canon.display());
        }
    }
    let mut next = state.clone();
    next.roots.push(root_str.clone());
    if next.primary.is_none() {
        next.primary = Some(root_str);
    }
    if let Some(file) = next.workspace_file.clone() {
        write_workspace_folders(&PathBuf::from(&file), &next.roots)?;
    }
    Ok(next)
}

/// Rewrites the `folders` array of a `.code-workspace` file, keeping every
/// other top-level key untouched.
fn write_workspace_folders(file: &Path, roots: &[String]) -> Result<()> {
    let raw = fs::read_to_string(file).context("read .code-workspace")?;
    let mut value: serde_json::Value =
        serde_json::from_str(&raw).context("parse .code-workspace")?;
    let base = file.parent().context("workspace file has no parent")?;
    let folders: Vec<serde_json::Value> = roots
        .iter()
        .map(|root| {
            // Relative to the workspace file's dir; the primary root that
            // hosts the file itself becomes "." (VS Code convention).
            let rel = std::path::Path::new(root)
                .strip_prefix(base)
                .map(|p| p.display().to_string())
                .unwrap_or_else(|_| root.clone());
            let rel = if rel.is_empty() { ".".to_string() } else { rel };
            serde_json::json!({ "path": rel })
        })
        .collect();
    value["folders"] = serde_json::Value::Array(folders);
    fs::write(file, format!("{}\n", serde_json::to_string_pretty(&value)?))
        .context("write .code-workspace")
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn create_workspace_writes_vscode_file() {
        let dir = tempdir().expect("tempdir");
        let state = create_workspace(dir.path(), "demo").expect("create");
        let file = dir.path().join("demo").join("demo.code-workspace");
        assert!(file.is_file());
        let parsed: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(&file).expect("read")).expect("json");
        assert_eq!(parsed["folders"][0]["path"], ".");
        let opened = open_workspace(&file).expect("open code-workspace");
        assert_eq!(opened.primary, state.primary);
        assert_eq!(opened.workspace_file, state.workspace_file);
    }

    #[test]
    fn open_folder_workspace() {
        let dir = tempdir().expect("tempdir");
        let state = open_workspace(dir.path()).expect("open folder");
        assert_eq!(state.roots.len(), 1);
        assert!(state.workspace_file.is_none());
    }

    #[test]
    fn add_folder_extends_roots_and_rewrites_workspace_file() {
        let dir = tempdir().expect("tempdir");
        let ws = dir.path().join("ws");
        let extra = dir.path().join("extra");
        fs::create_dir_all(&ws).expect("mkdir ws");
        fs::create_dir_all(&extra).expect("mkdir extra");
        let state = open_workspace(&ws).expect("open");
        let file = ws.join("ws.code-workspace");
        fs::write(&file, r#"{"folders":[{"path":"."}],"settings":{}}"#).expect("write ws file");
        let state = WorkspaceState {
            workspace_file: Some(file.display().to_string()),
            ..state
        };

        let next = add_folder(&state, &extra).expect("add folder");
        assert_eq!(next.roots.len(), 2);
        let parsed: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(&file).expect("read")).expect("json");
        assert_eq!(parsed["folders"].as_array().expect("folders").len(), 2);

        // Duplicate and overlapping additions are rejected.
        assert!(add_folder(&next, &extra).is_err());
        assert!(add_folder(&next, &ws).is_err());
    }

    #[test]
    fn add_folder_without_workspace_persists_roots_only() {
        let dir = tempdir().expect("tempdir");
        let a = dir.path().join("app");
        let b = dir.path().join("app-web");
        let nested = a.join("sub");
        fs::create_dir_all(&nested).expect("mkdir app/sub");
        fs::create_dir_all(&b).expect("mkdir app-web");
        let state = open_workspace(&a).expect("open");
        let next = add_folder(&state, &b).expect("sibling with shared prefix should succeed");
        assert_eq!(next.roots.len(), 2);
        assert!(next.workspace_file.is_none());
        assert!(add_folder(&state, &a).is_err(), "duplicate rejected");
        assert!(
            add_folder(&state, &nested).is_err(),
            "nested folder rejected"
        );
    }

    #[test]
    fn workspace_roots_lists_workspace_folders_and_single_dir() {
        let dir = tempdir().expect("tempdir");
        let ws = dir.path().join("ws");
        let p1 = ws.join("backend");
        let p2 = ws.join("frontend");
        fs::create_dir_all(&p1).expect("mkdir p1");
        fs::create_dir_all(&p2).expect("mkdir p2");
        let file = ws.join("monorepo.code-workspace");
        fs::write(
            &file,
            r#"{"folders":[{"path":"backend"},{"path":"frontend"}],"settings":{}}"#,
        )
        .expect("write ws");

        let roots = workspace_roots(&file).expect("workspace roots");
        assert_eq!(roots.len(), 2);
        assert_eq!(roots[0].0, "backend");
        assert!(roots[0].1.ends_with("/backend") || roots[0].1.ends_with("\\backend"));

        let single = workspace_roots(&p1).expect("single dir");
        assert_eq!(single.len(), 1);
        assert_eq!(single[0].0, "backend");
    }

    #[test]
    fn save_workspace_in_handles_concurrent_writes_without_enoent() {
        let dir = tempdir().expect("tempdir");
        let handles: Vec<_> = (0..8)
            .map(|i| {
                let path = dir.path().to_path_buf();
                std::thread::spawn(move || {
                    for j in 0..20 {
                        let state = WorkspaceState {
                            roots: vec![format!("/tmp/w-{i}-{j}")],
                            primary: Some(format!("/tmp/w-{i}-{j}")),
                            workspace_file: None,
                            open_file: None,
                        };
                        save_workspace_in(&path, &state).expect("concurrent save");
                    }
                })
            })
            .collect();
        for handle in handles {
            handle.join().expect("thread join");
        }
        let raw = fs::read_to_string(dir.path().join("web-workspace.json")).expect("read");
        let parsed: WorkspaceState = serde_json::from_str(&raw).expect("valid json");
        assert!(parsed.primary.is_some());
    }
}
