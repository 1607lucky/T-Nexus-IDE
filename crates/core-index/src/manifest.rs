use anyhow::Result;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::Path;

/// Tracks blake3 content hashes per relative file path for incremental indexing.
#[derive(Debug, Default, Serialize, Deserialize)]
pub struct IndexManifest {
    pub files: HashMap<String, FileEntry>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FileEntry {
    pub hash: String,
    pub chunk_count: usize,
}

impl IndexManifest {
    pub fn load(path: &Path) -> Self {
        match fs::read_to_string(path) {
            Ok(raw) => serde_json::from_str(&raw).unwrap_or_default(),
            Err(_) => Self::default(),
        }
    }

    pub fn save(&self, path: &Path) -> Result<()> {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        let data = serde_json::to_string_pretty(self)?;
        // Atomic replace: a concurrent `status()` reader must never observe a
        // truncated/missing manifest (it would report the index as absent).
        let tmp = path.with_extension("json.tmp");
        fs::write(&tmp, data)?;
        fs::rename(&tmp, path)?;
        Ok(())
    }

    pub fn total_chunks(&self) -> usize {
        self.files.values().map(|e| e.chunk_count).sum()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn save_replaces_manifest_atomically_without_tmp_leftover() {
        let dir = tempfile::tempdir().expect("tempdir");
        let path = dir.path().join("manifest.json");

        let mut manifest = IndexManifest::default();
        manifest.files.insert(
            "a.py".to_string(),
            FileEntry {
                hash: "h1".to_string(),
                chunk_count: 3,
            },
        );
        manifest.save(&path).expect("save v1");

        let loaded = IndexManifest::load(&path);
        assert_eq!(loaded.files.len(), 1);
        assert_eq!(loaded.total_chunks(), 3);

        // Second save replaces the file; no .tmp file may remain.
        let mut next = IndexManifest::default();
        next.files.insert(
            "b.py".to_string(),
            FileEntry {
                hash: "h2".to_string(),
                chunk_count: 5,
            },
        );
        next.save(&path).expect("save v2");

        assert_eq!(IndexManifest::load(&path).total_chunks(), 5);
        assert!(
            !path.with_extension("json.tmp").exists(),
            "tmp file must be renamed away"
        );
    }

    #[test]
    fn load_missing_or_partial_manifest_defaults_to_empty() {
        let dir = tempfile::tempdir().expect("tempdir");
        assert_eq!(
            IndexManifest::load(&dir.path().join("none.json"))
                .files
                .len(),
            0
        );
        let partial = dir.path().join("partial.json");
        std::fs::write(&partial, "{\"files\": {").expect("write partial");
        assert_eq!(IndexManifest::load(&partial).files.len(), 0);
    }
}
