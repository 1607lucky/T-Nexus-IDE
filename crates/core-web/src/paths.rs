use std::path::{Path, PathBuf};

use anyhow::{bail, Context, Result};

pub fn home_dir() -> PathBuf {
    std::env::var("HOME")
        .or_else(|_| std::env::var("USERPROFILE"))
        .map(PathBuf::from)
        .unwrap_or_else(|_| PathBuf::from("."))
}

pub fn tnexus_home() -> PathBuf {
    home_dir().join(".t-nexus")
}

pub fn canonicalize_existing(path: &Path) -> Result<PathBuf> {
    path.canonicalize()
        .with_context(|| format!("path not found: {}", path.display()))
}

pub fn reject_dotdot(raw: &str) -> Result<()> {
    if raw.split(['/', '\\']).any(|part| part == "..") {
        bail!("path traversal is not allowed");
    }
    Ok(())
}

pub fn is_git_path(path: &Path) -> bool {
    path.components().any(|c| c.as_os_str() == ".git")
}

pub fn web_port() -> u16 {
    std::env::var("TNEXUS_WEB_PORT")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(3847)
}
