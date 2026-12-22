use std::fs;
use std::path::{Path, PathBuf};

use anyhow::{bail, Context, Result};
use serde::Serialize;

use crate::paths::{canonicalize_existing, is_git_path, reject_dotdot};
use crate::workspace::WorkspaceState;

const SKIP_NAMES: &[&str] = &[".git", "node_modules", "target", "dist", ".t-nexus"];
const MAX_READ_BYTES: u64 = 1_500_000;
const MAX_LIST: usize = 400;

#[derive(Debug, Serialize)]
pub struct DirEntry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
}

pub fn browse(path: &Path) -> Result<(PathBuf, Vec<DirEntry>)> {
    reject_dotdot(&path.to_string_lossy())?;
    let path = if path.as_os_str().is_empty() {
        canonicalize_existing(&crate::paths::home_dir())?
    } else {
        canonicalize_existing(path)?
    };
    let entries = list_dir(&path, false)?;
    Ok((path, entries))
}

pub fn list_workspace(state: &WorkspaceState, rel: &str) -> Result<Vec<DirEntry>> {
    let root = primary_root(state)?;
    let dir = resolve_in_workspace(state, rel)?;
    let mut entries = list_dir(&dir, true)?;
    for entry in &mut entries {
        if let Ok(stripped) = Path::new(&entry.path).strip_prefix(&root) {
            entry.path = stripped.display().to_string();
        }
    }
    Ok(entries)
}

pub fn read_workspace_file(state: &WorkspaceState, rel: &str) -> Result<String> {
    let path = resolve_in_workspace(state, rel)?;
    if is_git_path(&path) {
        bail!(".git is not readable through the editor");
    }
    let meta = fs::metadata(&path).with_context(|| format!("stat {}", path.display()))?;
    if meta.len() > MAX_READ_BYTES {
        bail!("file is too large to open");
    }
    fs::read_to_string(&path).with_context(|| format!("read {}", path.display()))
}

pub fn write_workspace_file(state: &WorkspaceState, rel: &str, content: &str) -> Result<()> {
    let path = resolve_in_workspace(state, rel)?;
    if is_git_path(&path) {
        bail!("refusing to write .git");
    }
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::write(&path, content).with_context(|| format!("write {}", path.display()))
}

pub fn read_image_data_url(state: &WorkspaceState, rel: &str) -> Option<String> {
    let abs = resolve_in_workspace(state, rel).ok()?;
    let meta = fs::metadata(&abs).ok()?;
    if meta.len() > 8 * 1024 * 1024 {
        return None;
    }
    let bytes = fs::read(&abs).ok()?;
    let mime = match abs
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("")
        .to_ascii_lowercase()
        .as_str()
    {
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "svg" => "image/svg+xml",
        _ => "image/png",
    };
    Some(format!("data:{mime};base64,{}", encode_base64(&bytes)))
}

fn encode_base64(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as usize;
        let b1 = *chunk.get(1).unwrap_or(&0) as usize;
        let b2 = *chunk.get(2).unwrap_or(&0) as usize;
        out.push(TABLE[b0 >> 2] as char);
        out.push(TABLE[((b0 & 3) << 4) | (b1 >> 4)] as char);
        out.push(if chunk.len() > 1 {
            TABLE[((b1 & 15) << 2) | (b2 >> 6)] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            TABLE[b2 & 63] as char
        } else {
            '='
        });
    }
    out
}

pub fn resolve_in_workspace(state: &WorkspaceState, rel: &str) -> Result<PathBuf> {
    reject_dotdot(rel)?;
    let root = primary_root(state)?;
    let normalized = rel.replace('\\', "/");
    let trimmed = normalized.trim_start_matches("./");

    let joined = if trimmed.is_empty() {
        root.clone()
    } else if Path::new(trimmed).is_absolute() {
        PathBuf::from(trimmed)
    } else if let Some(routed) = route_multi_root(&state.roots, trimmed) {
        routed
    } else {
        root.join(trimmed)
    };

    let canon = canonicalize_nearest(&joined)?;
    let allowed = state.roots.iter().any(|item| {
        let root_path = Path::new(item);
        let canon_root = root_path
            .canonicalize()
            .unwrap_or_else(|_| root_path.to_path_buf());
        canon.starts_with(&canon_root) || canon.starts_with(root_path)
    });
    if !allowed {
        bail!("path is outside the open workspace");
    }
    Ok(canon)
}

fn route_multi_root(roots: &[String], trimmed: &str) -> Option<PathBuf> {
    if roots.len() <= 1 {
        return None;
    }
    for root in roots {
        let root_path = Path::new(root);
        let name = root_path
            .file_name()
            .map(|n| n.to_string_lossy().to_string())?;
        if trimmed == name {
            return Some(root_path.to_path_buf());
        }
        if let Some(inner) = trimmed.strip_prefix(&format!("{name}/")) {
            return Some(root_path.join(inner));
        }
    }
    None
}

fn canonicalize_nearest(path: &Path) -> Result<PathBuf> {
    if path.exists() {
        return canonicalize_existing(path);
    }
    let mut cur = path.to_path_buf();
    let mut tail = Vec::new();
    while !cur.exists() {
        let Some(name) = cur.file_name() else {
            return Ok(path.to_path_buf());
        };
        tail.push(name.to_os_string());
        if !cur.pop() {
            return Ok(path.to_path_buf());
        }
    }
    let mut base = canonicalize_existing(&cur)?;
    for part in tail.into_iter().rev() {
        base.push(part);
    }
    Ok(base)
}

fn primary_root(state: &WorkspaceState) -> Result<PathBuf> {
    state
        .primary
        .as_ref()
        .map(PathBuf::from)
        .context("no workspace is open")
}

fn list_dir(path: &Path, skip_hidden_build: bool) -> Result<Vec<DirEntry>> {
    if !path.is_dir() {
        bail!("not a directory: {}", path.display());
    }
    let mut entries = Vec::new();
    for item in fs::read_dir(path).with_context(|| format!("list {}", path.display()))? {
        let item = item?;
        let name = item.file_name().to_string_lossy().to_string();
        if skip_hidden_build && SKIP_NAMES.contains(&name.as_str()) {
            continue;
        }
        let meta = item.metadata()?;
        entries.push(DirEntry {
            name,
            path: item.path().display().to_string(),
            is_dir: meta.is_dir(),
        });
        if entries.len() >= MAX_LIST {
            break;
        }
    }
    entries.sort_by(|a, b| b.is_dir.cmp(&a.is_dir).then(a.name.cmp(&b.name)));
    Ok(entries)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn resolves_multi_root_prefixed_paths() {
        let dir = tempdir().expect("tempdir");
        let a = dir.path().join("proj-a");
        let b = dir.path().join("proj-b");
        fs::create_dir_all(a.join("src")).expect("mkdir a");
        fs::create_dir_all(b.join("src")).expect("mkdir b");
        fs::write(b.join("src/Foo.java"), "class Foo {}").expect("write");

        let ws = WorkspaceState {
            roots: vec![a.display().to_string(), b.display().to_string()],
            primary: Some(a.display().to_string()),
            workspace_file: None,
            open_file: None,
        };
        let resolved = resolve_in_workspace(&ws, "proj-b/src/Foo.java").expect("resolve");
        assert_eq!(resolved, b.join("src/Foo.java").canonicalize().unwrap());
    }
}
