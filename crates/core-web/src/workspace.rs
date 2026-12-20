use std::fs;
use std::path::{Path, PathBuf};

use anyhow::{bail, Context, Result};
use serde::{Deserialize, Serialize};

use crate::paths::{canonicalize_existing, reject_dotdot};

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
}
