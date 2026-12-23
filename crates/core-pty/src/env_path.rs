//! Ensures GUI/LaunchAgent-spawned shells on Unix still locate standard dev toolchains
//! (Homebrew, Cargo, nvm/volta/fnm/mise/asdf) without overriding existing PATH entries.

use std::collections::HashSet;
use std::path::{Path, PathBuf};

#[cfg(unix)]
pub fn enriched_path() -> Option<String> {
    let current = std::env::var("PATH").unwrap_or_default();
    let home = std::env::var("HOME").ok().map(PathBuf::from);
    Some(merge_path(&current, home.as_deref()))
}

#[cfg(not(unix))]
pub fn enriched_path() -> Option<String> {
    None
}

#[cfg(any(unix, test))]
fn merge_path(current: &str, home: Option<&Path>) -> String {
    let mut seen = HashSet::new();
    let mut parts: Vec<String> = Vec::new();
    for entry in current.split(':').filter(|s| !s.is_empty()) {
        if seen.insert(entry.to_string()) {
            parts.push(entry.to_string());
        }
    }

    let mut extras: Vec<PathBuf> = vec![
        PathBuf::from("/opt/homebrew/bin"),
        PathBuf::from("/opt/homebrew/sbin"),
        PathBuf::from("/usr/local/bin"),
    ];
    if let Some(h) = home {
        extras.push(h.join(".cargo/bin"));
        extras.push(h.join(".local/bin"));
        extras.push(h.join(".volta/bin"));
        extras.push(h.join(".fnm/current/bin"));
        extras.push(h.join(".mise/shims"));
        extras.push(h.join(".asdf/shims"));
        if let Some(nvm_bin) = latest_nvm_bin(h) {
            extras.push(nvm_bin);
        }
    }

    for dir in extras {
        if dir.is_dir() {
            let s = dir.to_string_lossy().to_string();
            if seen.insert(s.clone()) {
                parts.push(s);
            }
        }
    }
    parts.join(":")
}

#[cfg(any(unix, test))]
fn latest_nvm_bin(home: &Path) -> Option<PathBuf> {
    let versions_dir = home.join(".nvm/versions/node");
    let entries = std::fs::read_dir(versions_dir).ok()?;
    let mut bins: Vec<(Vec<u32>, PathBuf)> = entries
        .filter_map(Result::ok)
        .filter_map(|e| {
            let bin = e.path().join("bin");
            if !bin.is_dir() {
                return None;
            }
            let name = e.file_name().to_string_lossy().to_string();
            let ver: Vec<u32> = name
                .trim_start_matches('v')
                .split('.')
                .filter_map(|p| p.parse::<u32>().ok())
                .collect();
            Some((ver, bin))
        })
        .collect();
    bins.sort_by(|a, b| a.0.cmp(&b.0));
    bins.pop().map(|(_, p)| p)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn appends_existing_home_toolchains_without_duplicates() {
        let dir = std::env::temp_dir().join(format!("tnexus-path-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        let cargo_bin = dir.join(".cargo/bin");
        let nvm_v18 = dir.join(".nvm/versions/node/v18.17.0/bin");
        let nvm_v24 = dir.join(".nvm/versions/node/v24.22.3/bin");
        std::fs::create_dir_all(&cargo_bin).unwrap();
        std::fs::create_dir_all(&nvm_v18).unwrap();
        std::fs::create_dir_all(&nvm_v24).unwrap();

        let merged = merge_path("/usr/bin:/bin", Some(&dir));
        assert!(merged.starts_with("/usr/bin:/bin"));
        assert!(merged.contains(&cargo_bin.to_string_lossy().to_string()));
        assert!(merged.contains(&nvm_v24.to_string_lossy().to_string()));
        assert!(!merged.contains(&nvm_v18.to_string_lossy().to_string()));

        let _ = std::fs::remove_dir_all(&dir);
    }
}
