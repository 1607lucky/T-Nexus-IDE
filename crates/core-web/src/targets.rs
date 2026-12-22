use std::fs;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use anyhow::{bail, Context, Result};
use serde::{Deserialize, Serialize};

use crate::paths::{canonicalize_existing, home_dir, reject_dotdot, tnexus_home};
use crate::workspace::{self, WorkspaceState};

const MAX_TARGETS: usize = 50;
const TARGETS_FILE: &str = "web-targets.json";

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum TargetKind {
    Project,
    Workspace,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct WorkspaceTarget {
    pub kind: TargetKind,
    pub name: String,
    pub path: String,
    pub primary: String,
    #[serde(rename = "updatedAt")]
    pub updated_at: u64,
}

pub fn list_targets() -> Vec<WorkspaceTarget> {
    list_targets_in(&tnexus_home())
}

pub fn default_parent() -> String {
    default_parent_in(&tnexus_home())
}

pub fn create_project(parent: &Path, name: &str) -> Result<WorkspaceState> {
    let name = name.trim();
    if name.is_empty() || name.contains('/') || name.contains('\\') || name == "." || name == ".." {
        bail!("invalid project name");
    }
    reject_dotdot(&parent.to_string_lossy())?;
    let parent = canonicalize_existing(parent)?;
    if !parent.is_dir() {
        bail!("parent is not a directory");
    }
    let root = parent.join(name);
    if root.exists() {
        bail!("project already exists: {}", root.display());
    }
    fs::create_dir_all(&root).context("create project folder")?;
    let root_str = root.display().to_string();
    Ok(WorkspaceState {
        roots: vec![root_str.clone()],
        primary: Some(root_str),
        workspace_file: None,
        open_file: None,
    })
}

pub fn create_target(
    kind: TargetKind,
    parent: &Path,
    name: &str,
) -> Result<(WorkspaceTarget, Vec<WorkspaceTarget>)> {
    create_target_in(&tnexus_home(), kind, parent, name)
}

pub fn register_target(path: &Path) -> Result<(WorkspaceTarget, Vec<WorkspaceTarget>)> {
    register_target_in(&tnexus_home(), path)
}

pub fn record_workspace_state(state: &WorkspaceState) -> Result<Option<WorkspaceTarget>> {
    record_workspace_state_in(&tnexus_home(), state)
}

pub fn remove_target(path: &str) -> Result<Vec<WorkspaceTarget>> {
    let store_dir = tnexus_home();
    let mut items = read_targets(&store_dir);
    items.retain(|item| item.path != path);
    write_targets(&store_dir, &items)?;
    let wt_root = store_dir.join("worktrees");
    let wt_path = Path::new(path);
    if wt_path.starts_with(&wt_root) && wt_path.is_dir() {
        remove_worktree_dir(wt_path);
    }
    Ok(list_targets_in(&store_dir))
}

fn remove_worktree_dir(wt_path: &Path) {
    let common = std::process::Command::new("git")
        .args([
            "-C",
            &wt_path.to_string_lossy(),
            "rev-parse",
            "--git-common-dir",
        ])
        .output()
        .ok()
        .filter(|o| o.status.success())
        .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
        .filter(|s| !s.is_empty());
    if let Some(common_raw) = common {
        let common_path = Path::new(&common_raw);
        let common_abs = if common_path.is_absolute() {
            common_path.to_path_buf()
        } else {
            wt_path.join(common_path)
        };
        if let Some(main_repo) = common_abs.parent() {
            let _ = std::process::Command::new("git")
                .args([
                    "-C",
                    &main_repo.to_string_lossy(),
                    "worktree",
                    "remove",
                    "--force",
                    &wt_path.to_string_lossy(),
                ])
                .output();
        }
    }
    if wt_path.is_dir() {
        let _ = fs::remove_dir_all(wt_path);
    }
}

pub fn create_worktree_target(
    source_path: &Path,
    label: &str,
) -> Result<(WorkspaceTarget, Vec<WorkspaceTarget>)> {
    let state = workspace::open_workspace(source_path)?;
    let root = PathBuf::from(state.primary.context("target has no primary folder")?);
    let check = std::process::Command::new("git")
        .args([
            "-C",
            &root.to_string_lossy(),
            "rev-parse",
            "--is-inside-work-tree",
        ])
        .output()
        .context("run git rev-parse")?;
    if !check.status.success() {
        bail!("当前目标不是 Git 仓库，无法创建 Worktree");
    }
    let repo_name = display_name(&root, false);
    let slug = sanitize_slug(label);
    let stamp = now_ms() % 100_000;
    let branch = format!("tnexus/{slug}-{stamp}");
    let wt_base = tnexus_home().join("worktrees");
    fs::create_dir_all(&wt_base)?;
    let wt_dir = wt_base.join(format!("{repo_name}-{slug}-{stamp}"));
    let out = std::process::Command::new("git")
        .args([
            "-C",
            &root.to_string_lossy(),
            "worktree",
            "add",
            "-b",
            &branch,
            &wt_dir.to_string_lossy(),
        ])
        .output()
        .context("run git worktree add")?;
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr);
        bail!("创建 Git Worktree 失败: {}", stderr.trim());
    }
    register_target(&wt_dir)
}

fn sanitize_slug(raw: &str) -> String {
    let slug: String = raw
        .trim()
        .chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '-' || c == '_' {
                c.to_ascii_lowercase()
            } else {
                '-'
            }
        })
        .collect();
    let trimmed = slug.trim_matches('-');
    if trimmed.is_empty() {
        "session".into()
    } else {
        trimmed.chars().take(24).collect()
    }
}

fn create_target_in(
    store_dir: &Path,
    kind: TargetKind,
    parent: &Path,
    name: &str,
) -> Result<(WorkspaceTarget, Vec<WorkspaceTarget>)> {
    let state = match kind {
        TargetKind::Project => create_project(parent, name)?,
        TargetKind::Workspace => workspace::create_workspace(parent, name)?,
    };
    let target = target_from_state(&state).context("created target missing primary path")?;
    let targets = upsert_target_in(store_dir, target.clone())?;
    Ok((target, targets))
}

fn register_target_in(
    store_dir: &Path,
    path: &Path,
) -> Result<(WorkspaceTarget, Vec<WorkspaceTarget>)> {
    let state = workspace::open_workspace(path)?;
    let target = target_from_state(&state).context("target missing primary path")?;
    let targets = upsert_target_in(store_dir, target.clone())?;
    Ok((target, targets))
}

fn record_workspace_state_in(
    store_dir: &Path,
    state: &WorkspaceState,
) -> Result<Option<WorkspaceTarget>> {
    let Some(target) = target_from_state(state) else {
        return Ok(None);
    };
    let _ = upsert_target_in(store_dir, target.clone())?;
    Ok(Some(target))
}

fn list_targets_in(store_dir: &Path) -> Vec<WorkspaceTarget> {
    let mut items = read_targets(store_dir);
    items.retain(|item| Path::new(&item.path).exists());
    items.sort_by_key(|a| std::cmp::Reverse(a.updated_at));
    items
}

fn default_parent_in(store_dir: &Path) -> String {
    let fallback = home_dir();
    let candidate = list_targets_in(store_dir)
        .into_iter()
        .find_map(|item| {
            let p = PathBuf::from(&item.primary);
            p.parent()
                .filter(|parent| parent.is_dir())
                .map(Path::to_path_buf)
        })
        .unwrap_or(fallback);
    candidate.display().to_string()
}

fn upsert_target_in(store_dir: &Path, target: WorkspaceTarget) -> Result<Vec<WorkspaceTarget>> {
    let mut items = read_targets(store_dir);
    items.retain(|item| item.path != target.path);
    items.insert(0, target);
    items.truncate(MAX_TARGETS);
    write_targets(store_dir, &items)?;
    Ok(list_targets_in(store_dir))
}

fn target_from_state(state: &WorkspaceState) -> Option<WorkspaceTarget> {
    let primary = state.primary.clone()?;
    let (kind, path, name) = match &state.workspace_file {
        Some(ws_file) => (
            TargetKind::Workspace,
            ws_file.clone(),
            display_name(Path::new(ws_file), true),
        ),
        None => (
            TargetKind::Project,
            primary.clone(),
            display_name(Path::new(&primary), false),
        ),
    };
    Some(WorkspaceTarget {
        kind,
        name,
        path,
        primary,
        updated_at: now_ms(),
    })
}

fn display_name(path: &Path, strip_ext: bool) -> String {
    let raw = if strip_ext {
        path.file_stem()
    } else {
        path.file_name()
    };
    raw.and_then(|s| s.to_str())
        .filter(|s| !s.is_empty())
        .unwrap_or("untitled")
        .to_string()
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn read_targets(store_dir: &Path) -> Vec<WorkspaceTarget> {
    fs::read_to_string(store_dir.join(TARGETS_FILE))
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

fn write_targets(store_dir: &Path, items: &[WorkspaceTarget]) -> Result<()> {
    fs::create_dir_all(store_dir)?;
    fs::write(
        store_dir.join(TARGETS_FILE),
        format!("{}\n", serde_json::to_string_pretty(items)?),
    )
    .with_context(|| format!("write {TARGETS_FILE}"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn create_project_and_workspace_records_both_kinds() {
        let store = tempdir().expect("store");
        let parent = tempdir().expect("parent");

        let (proj, list1) =
            create_target_in(store.path(), TargetKind::Project, parent.path(), "app-one")
                .expect("create project");
        assert_eq!(proj.kind, TargetKind::Project);
        assert_eq!(proj.name, "app-one");
        assert!(Path::new(&proj.path).is_dir());
        assert_eq!(list1.len(), 1);

        let (ws, list2) = create_target_in(
            store.path(),
            TargetKind::Workspace,
            parent.path(),
            "mono-ws",
        )
        .expect("create workspace");
        assert_eq!(ws.kind, TargetKind::Workspace);
        assert_eq!(ws.name, "mono-ws");
        assert!(ws.path.ends_with("mono-ws.code-workspace"));
        assert!(Path::new(&ws.path).is_file());
        assert_eq!(list2.len(), 2);
    }

    #[test]
    fn register_existing_folder_as_project() {
        let store = tempdir().expect("store");
        let folder = tempdir().expect("folder");
        let (target, list) = register_target_in(store.path(), folder.path()).expect("register");
        assert_eq!(target.kind, TargetKind::Project);
        assert_eq!(list.len(), 1);
    }

    #[test]
    fn reject_invalid_project_name() {
        let parent = tempdir().expect("parent");
        assert!(create_project(parent.path(), "../bad").is_err());
        assert!(create_project(parent.path(), "").is_err());
    }
}
