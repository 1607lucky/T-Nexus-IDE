use anyhow::{bail, Result};
use std::path::{Component, Path, PathBuf};

/// Resolves a relative path inside `workspace_root`, rejecting absolute paths and `..` traversal.
pub fn resolve_safe_path(workspace_root: &Path, rel: &str) -> Result<PathBuf> {
    let rel_path = Path::new(rel);
    if rel_path.is_absolute() {
        bail!("Absolute paths are not allowed; use a path relative to the workspace root");
    }
    for comp in rel_path.components() {
        if matches!(comp, Component::ParentDir) {
            bail!("Path traversal (`..`) is not allowed: {rel}");
        }
    }
    Ok(workspace_root.join(rel_path))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn allows_nested_relative_paths() {
        let root = Path::new("/tmp/project");
        let resolved = resolve_safe_path(root, "src/main.rs").unwrap();
        assert_eq!(resolved, PathBuf::from("/tmp/project/src/main.rs"));
    }

    #[test]
    fn rejects_parent_traversal() {
        let root = Path::new("/tmp/project");
        assert!(resolve_safe_path(root, "../secret.txt").is_err());
        assert!(resolve_safe_path(root, "src/../../etc/passwd").is_err());
    }

    #[test]
    fn rejects_absolute_paths() {
        let root = Path::new("/tmp/project");
        assert!(resolve_safe_path(root, "/etc/passwd").is_err());
    }
}
