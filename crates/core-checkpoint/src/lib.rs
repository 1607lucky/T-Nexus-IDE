//! Shadow workspace snapshot & one-click rollback manager.
//! Snapshots are stored outside the repo under `~/.t-nexus/workspaces/<hash>/checkpoints/`
//! so the user's Git working tree is never polluted.

use std::fs;
use std::path::{Component, Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use anyhow::{bail, Context, Result};
use serde::{Deserialize, Serialize};
use tnexus_protocol::CheckpointSummary;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
struct SavedFileState {
    rel_path: String,
    existed: bool,
    #[serde(default)]
    backup_blob: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct CheckpointRecord {
    id: String,
    session_id: String,
    summary: String,
    created_at_ms: u64,
    files: Vec<SavedFileState>,
}

pub struct CheckpointManager;

impl CheckpointManager {
    fn base_dir(workspace_root: &Path) -> PathBuf {
        let canonical = workspace_root
            .canonicalize()
            .unwrap_or_else(|_| workspace_root.to_path_buf());
        let hash = fnv1a_hex(canonical.to_string_lossy().as_bytes());
        global_tnexus_dir()
            .join("workspaces")
            .join(hash)
            .join("checkpoints")
    }

    /// Saves pre-edit snapshots of the given relative file paths before the Agent modifies them.
    pub fn create_snapshot(
        workspace_root: &Path,
        session_id: &str,
        summary: &str,
        rel_paths: &[String],
    ) -> Result<CheckpointSummary> {
        let id = format!("cp-{}", &Uuid::new_v4().to_string()[..8]);
        let cp_dir = Self::base_dir(workspace_root).join(&id);
        let blobs_dir = cp_dir.join("blobs");
        fs::create_dir_all(&blobs_dir)?;

        let mut saved_files = Vec::new();
        for (idx, rel) in rel_paths.iter().enumerate() {
            let full_path = resolve_rel_path(workspace_root, rel)?;
            if full_path.exists() && full_path.is_file() {
                let blob_name = format!("file_{idx}.bak");
                fs::copy(&full_path, blobs_dir.join(&blob_name))?;
                saved_files.push(SavedFileState {
                    rel_path: rel.clone(),
                    existed: true,
                    backup_blob: Some(blob_name),
                });
            } else {
                saved_files.push(SavedFileState {
                    rel_path: rel.clone(),
                    existed: false,
                    backup_blob: None,
                });
            }
        }

        let created_at_ms = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);

        let record = CheckpointRecord {
            id: id.clone(),
            session_id: session_id.to_string(),
            summary: summary.to_string(),
            created_at_ms,
            files: saved_files,
        };

        fs::write(
            cp_dir.join("meta.json"),
            serde_json::to_string_pretty(&record)?,
        )?;

        Ok(CheckpointSummary {
            id,
            session_id: record.session_id,
            summary: record.summary,
            files: rel_paths.to_vec(),
            created_at_ms,
        })
    }

    /// Lists all checkpoints sorted newest-first.
    pub fn list(workspace_root: &Path) -> Result<Vec<CheckpointSummary>> {
        let base = Self::base_dir(workspace_root);
        if !base.exists() {
            return Ok(Vec::new());
        }

        let mut out = Vec::new();
        for entry in fs::read_dir(base)?.flatten() {
            let meta_path = entry.path().join("meta.json");
            if let Ok(raw) = fs::read_to_string(meta_path) {
                if let Ok(rec) = serde_json::from_str::<CheckpointRecord>(&raw) {
                    out.push(CheckpointSummary {
                        id: rec.id,
                        session_id: rec.session_id,
                        summary: rec.summary,
                        files: rec.files.into_iter().map(|f| f.rel_path).collect(),
                        created_at_ms: rec.created_at_ms,
                    });
                }
            }
        }

        out.sort_by_key(|a| std::cmp::Reverse(a.created_at_ms));
        Ok(out)
    }

    /// Restores every file recorded in `checkpoint_id` back to its pre-edit state.
    pub fn restore(workspace_root: &Path, checkpoint_id: &str) -> Result<Vec<String>> {
        validate_checkpoint_id(checkpoint_id)?;
        let cp_dir = Self::base_dir(workspace_root).join(checkpoint_id);
        let raw = fs::read_to_string(cp_dir.join("meta.json"))
            .with_context(|| format!("Checkpoint not found: {checkpoint_id}"))?;
        let record: CheckpointRecord = serde_json::from_str(&raw)?;

        let mut restored = Vec::new();
        for file in record.files {
            let target = resolve_rel_path(workspace_root, &file.rel_path)?;
            if file.existed {
                if let Some(blob) = file.backup_blob {
                    if let Some(parent) = target.parent() {
                        fs::create_dir_all(parent)?;
                    }
                    fs::copy(cp_dir.join("blobs").join(blob), &target)?;
                    restored.push(file.rel_path);
                }
            } else if target.exists() {
                fs::remove_file(&target)
                    .with_context(|| format!("Failed to remove created file: {}", file.rel_path))?;
                restored.push(format!("{} (removed)", file.rel_path));
            }
        }

        Ok(restored)
    }

    /// Reads the pre-edit original file content stored inside `checkpoint_id`.
    pub fn read_original(
        workspace_root: &Path,
        checkpoint_id: &str,
        file_path: &str,
    ) -> Result<(bool, String)> {
        validate_checkpoint_id(checkpoint_id)?;
        let cp_dir = Self::base_dir(workspace_root).join(checkpoint_id);
        let raw = fs::read_to_string(cp_dir.join("meta.json"))
            .with_context(|| format!("Checkpoint not found: {checkpoint_id}"))?;
        let record: CheckpointRecord = serde_json::from_str(&raw)?;
        let norm = file_path.trim_start_matches("./");
        let entry = record
            .files
            .iter()
            .find(|f| f.rel_path == file_path || f.rel_path.trim_start_matches("./") == norm)
            .or_else(|| (record.files.len() == 1).then(|| &record.files[0]))
            .with_context(|| format!("File `{file_path}` not found in checkpoint"))?;
        if !entry.existed {
            return Ok((false, String::new()));
        }
        let blob = entry
            .backup_blob
            .as_deref()
            .context("Checkpoint blob missing")?;
        let content = fs::read_to_string(cp_dir.join("blobs").join(blob))
            .context("Failed to read checkpoint backup blob")?;
        Ok((true, content))
    }
}

fn validate_checkpoint_id(checkpoint_id: &str) -> Result<()> {
    let mut comps = Path::new(checkpoint_id).components();
    match (comps.next(), comps.next()) {
        (Some(Component::Normal(_)), None)
            if !checkpoint_id.contains('/') && !checkpoint_id.contains('\\') =>
        {
            Ok(())
        }
        _ => bail!("Invalid checkpoint id: {checkpoint_id}"),
    }
}

fn resolve_rel_path(workspace_root: &Path, rel_path: &str) -> Result<PathBuf> {
    let mut clean = PathBuf::new();
    for comp in Path::new(rel_path).components() {
        match comp {
            Component::Normal(part) => clean.push(part),
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                bail!("Invalid checkpoint file path: {rel_path}");
            }
        }
    }
    if clean.as_os_str().is_empty() {
        bail!("Empty checkpoint file path");
    }
    Ok(workspace_root.join(clean))
}

fn global_tnexus_dir() -> PathBuf {
    if let Ok(dir) = std::env::var("TNEXUS_DATA_DIR") {
        if !dir.trim().is_empty() {
            return PathBuf::from(dir);
        }
    }
    if let Ok(home) = std::env::var("HOME").or_else(|_| std::env::var("USERPROFILE")) {
        return PathBuf::from(home).join(".t-nexus");
    }
    std::env::temp_dir().join("t-nexus")
}

fn fnv1a_hex(bytes: &[u8]) -> String {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for &b in bytes {
        hash ^= u64::from(b);
        hash = hash.wrapping_mul(0x0100_0000_01b3);
    }
    format!("{hash:016x}")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn snapshot_and_restore_roundtrip() {
        let data_dir = std::env::temp_dir().join(format!("tnexus-data-{}", Uuid::new_v4()));
        std::env::set_var("TNEXUS_DATA_DIR", &data_dir);
        let dir = std::env::temp_dir().join(format!("tnexus-cp-test-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        let file = dir.join("hello.txt");
        fs::write(&file, "v1").unwrap();

        let cp = CheckpointManager::create_snapshot(
            &dir,
            "s1",
            "Modify hello.txt",
            &["hello.txt".to_string()],
        )
        .unwrap();

        fs::write(&file, "v2-broken").unwrap();
        assert_eq!(fs::read_to_string(&file).unwrap(), "v2-broken");

        let restored = CheckpointManager::restore(&dir, &cp.id).unwrap();
        assert_eq!(restored, vec!["hello.txt"]);
        assert_eq!(fs::read_to_string(&file).unwrap(), "v1");
        assert!(!dir.join(".t-nexus").exists());

        let _ = fs::remove_dir_all(&data_dir);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn rejects_traversal_in_checkpoint_id_and_paths() {
        let dir = std::env::temp_dir().join(format!("tnexus-cp-trav-{}", Uuid::new_v4()));
        fs::create_dir_all(&dir).unwrap();
        assert!(CheckpointManager::restore(&dir, "../escape").is_err());
        assert!(CheckpointManager::read_original(&dir, "a/b", "hello.txt").is_err());
        assert!(CheckpointManager::create_snapshot(
            &dir,
            "s1",
            "bad",
            &["../outside.txt".to_string()],
        )
        .is_err());
        let _ = fs::remove_dir_all(&dir);
    }
}
