use anyhow::{bail, Result};
use std::fs;
use std::path::{Component, Path, PathBuf};

const BLOCKED_EXACT_NAMES: &[&str] = &[
    "id_rsa",
    "id_ed25519",
    "credentials.json",
    ".npmrc",
    ".netrc",
];

const ALLOWED_ENV_TEMPLATES: &[&str] = &[".env.example", ".env.sample", ".env.template"];
const BLOCKED_EXTENSIONS: &[&str] = &[".pem", ".key", ".p12", ".pfx"];

/// Resolves a relative path inside `workspace_root`, rejecting absolute paths, `..` traversal,
/// built-in sensitive/protected paths (`.git/`, `.env*`, private keys), and `.t-nexusignore` rules.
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

    let normalized = rel.replace('\\', "/");
    let trimmed = normalized.trim_start_matches("./");
    if is_sensitive_path(trimmed) {
        bail!("Access to protected or sensitive file is blocked: {rel}");
    }
    if is_ignored_by_workspace(workspace_root, trimmed) {
        bail!("Access blocked by workspace ignore file: {rel}");
    }

    let candidate = workspace_root.join(rel_path);
    verify_within_workspace(workspace_root, &candidate, rel)?;
    Ok(candidate)
}

/// Rejects symlink escapes where an existing target or its nearest existing
/// parent resolves outside `workspace_root`.
fn verify_within_workspace(workspace_root: &Path, candidate: &Path, rel: &str) -> Result<()> {
    let Ok(canon_root) = workspace_root.canonicalize() else {
        return Ok(());
    };
    let mut probe = candidate.to_path_buf();
    while !probe.exists() {
        if !probe.pop() {
            return Ok(());
        }
    }
    let Ok(canon_probe) = probe.canonicalize() else {
        return Ok(());
    };
    if !canon_probe.starts_with(&canon_root) {
        bail!("Symlink escape outside workspace is not allowed: {rel}");
    }
    Ok(())
}

/// Returns true when `workspace_root` is the synthetic `~/.t-nexus/unbound` directory.
pub(crate) fn is_unbound_workspace(workspace_root: &Path) -> bool {
    workspace_root.file_name().and_then(|n| n.to_str()) == Some("unbound")
        && workspace_root
            .parent()
            .and_then(|p| p.file_name())
            .and_then(|n| n.to_str())
            == Some(".t-nexus")
}

/// Returns the display folder name for a workspace root.
pub fn root_folder_name(root: &Path) -> String {
    root.file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| root.to_string_lossy().to_string())
}

/// Resolves a relative path across one or more workspace roots.
/// In multi-root workspaces, paths prefixed with `<folder_name>/...` route to that root.
pub fn resolve_multi_root<'a>(
    roots: &'a [PathBuf],
    rel: &str,
) -> Result<(&'a Path, PathBuf, String)> {
    let primary = roots
        .first()
        .ok_or_else(|| anyhow::anyhow!("No workspace roots configured"))?;
    let normalized = rel.replace('\\', "/");
    let trimmed = normalized.trim_start_matches("./");

    if roots.len() > 1 {
        for root in roots {
            let name = root_folder_name(root);
            if trimmed == name {
                return Ok((root.as_path(), root.clone(), ".".to_string()));
            }
            if let Some(inner) = trimmed.strip_prefix(&format!("{name}/")) {
                let target = resolve_safe_path(root, inner)?;
                return Ok((root.as_path(), target, inner.to_string()));
            }
        }
    }

    let target = resolve_safe_path(primary, trimmed)?;
    Ok((primary.as_path(), target, trimmed.to_string()))
}

fn is_sensitive_path(rel: &str) -> bool {
    let segments: Vec<&str> = rel.split('/').filter(|s| !s.is_empty()).collect();
    if segments.first().is_some_and(|s| *s == ".git") {
        return true;
    }
    if segments
        .last()
        .is_some_and(|s| *s == ".t-nexusignore" || *s == ".cursorignore")
    {
        return true;
    }
    let Some(file_name) = segments.last().copied() else {
        return false;
    };
    let lower = file_name.to_ascii_lowercase();
    if BLOCKED_EXACT_NAMES.contains(&lower.as_str()) {
        return true;
    }
    if (lower == ".env" || lower.starts_with(".env."))
        && !ALLOWED_ENV_TEMPLATES.contains(&lower.as_str())
    {
        return true;
    }
    BLOCKED_EXTENSIONS.iter().any(|ext| lower.ends_with(ext))
}

fn is_ignored_by_workspace(workspace_root: &Path, rel: &str) -> bool {
    for name in [".t-nexusignore", ".cursorignore", ".cursorindexingignore"] {
        if file_ignores(&workspace_root.join(name), rel) {
            return true;
        }
    }
    if let Ok(home) = std::env::var("HOME").or_else(|_| std::env::var("USERPROFILE")) {
        if file_ignores(&PathBuf::from(home).join(".t-nexus/ignore"), rel) {
            return true;
        }
    }
    false
}

fn file_ignores(path: &Path, rel: &str) -> bool {
    let Ok(content) = fs::read_to_string(path) else {
        return false;
    };
    for raw_line in content.lines() {
        let pattern = raw_line.trim();
        if pattern.is_empty() || pattern.starts_with('#') || pattern.starts_with('!') {
            continue;
        }
        if matches_ignore_pattern(rel, pattern) {
            return true;
        }
    }
    false
}

fn matches_ignore_pattern(rel: &str, pattern: &str) -> bool {
    let pat = pattern.trim_start_matches('/');
    if let Some(dir) = pat.strip_suffix('/') {
        return rel == dir
            || rel.starts_with(&format!("{dir}/"))
            || rel.contains(&format!("/{dir}/"));
    }
    if let Some(suffix) = pat.strip_prefix("*.") {
        return rel.ends_with(&format!(".{suffix}"));
    }
    if !pat.contains('/') {
        return rel == pat || rel.split('/').any(|seg| seg == pat);
    }
    rel == pat || rel.starts_with(&format!("{pat}/"))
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

    #[test]
    fn blocks_sensitive_files_but_allows_env_example() {
        let root = Path::new("/tmp/project");
        assert!(resolve_safe_path(root, ".git/config").is_err());
        assert!(resolve_safe_path(root, ".env").is_err());
        assert!(resolve_safe_path(root, "config/.env.production").is_err());
        assert!(resolve_safe_path(root, "certs/server.pem").is_err());
        assert!(resolve_safe_path(root, "keys/private.key").is_err());
        assert!(resolve_safe_path(root, ".env.example").is_ok());
    }

    #[test]
    fn respects_workspace_tnexusignore() {
        let dir = std::env::temp_dir().join(format!("tnexus-ignore-test-{}", std::process::id()));
        let _ = fs::create_dir_all(&dir);
        fs::write(
            dir.join(".t-nexusignore"),
            "# comment\nsecrets/\n*.secret\nprivate.txt\n",
        )
        .unwrap();

        assert!(resolve_safe_path(&dir, "secrets/token.txt").is_err());
        assert!(resolve_safe_path(&dir, "app/foo.secret").is_err());
        assert!(resolve_safe_path(&dir, "nested/private.txt").is_err());
        assert!(resolve_safe_path(&dir, "src/lib.rs").is_ok());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn resolves_paths_across_multiple_workspace_roots() {
        let roots = vec![
            PathBuf::from("/tmp/ws/proj-a"),
            PathBuf::from("/tmp/ws/proj-b"),
        ];
        let (root, abs, inner) = resolve_multi_root(&roots, "proj-b/src/main.go").unwrap();
        assert_eq!(root, Path::new("/tmp/ws/proj-b"));
        assert_eq!(abs, PathBuf::from("/tmp/ws/proj-b/src/main.go"));
        assert_eq!(inner, "src/main.go");
    }

    #[cfg(unix)]
    #[test]
    fn blocks_symlink_escape_outside_workspace() {
        let base = std::env::temp_dir().join(format!("tnexus-sym-{}", std::process::id()));
        let ws = base.join("ws");
        let outside = base.join("outside");
        let _ = fs::remove_dir_all(&base);
        fs::create_dir_all(&ws).unwrap();
        fs::create_dir_all(&outside).unwrap();
        fs::write(outside.join("secret.txt"), "top-secret").unwrap();
        std::os::unix::fs::symlink(outside.join("secret.txt"), ws.join("leak.txt")).unwrap();

        assert!(resolve_safe_path(&ws, "leak.txt").is_err());

        let _ = fs::remove_dir_all(&base);
    }
}
