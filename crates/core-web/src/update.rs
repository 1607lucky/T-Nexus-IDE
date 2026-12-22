use std::fs;
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::SystemTime;

use anyhow::{bail, Context, Result};
use serde::{Deserialize, Serialize};

use crate::paths::tnexus_home;
use crate::settings::load_settings;
use crate::update_apply;
use crate::update_archive::{
    download_file, download_progress, stage_archive, validate_asset_name, verify_sha256,
};
use crate::update_net::fetch_latest;

const CHECK_TTL_MS: u64 = 24 * 60 * 60 * 1000;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateAsset {
    pub name: String,
    pub url: String,
    #[serde(default)]
    pub size: Option<u64>,
    #[serde(default)]
    pub sha256_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateCheckResult {
    pub current_version: String,
    pub latest_version: String,
    pub has_update: bool,
    pub release_url: String,
    #[serde(default)]
    pub published_at: Option<String>,
    #[serde(default)]
    pub notes: String,
    #[serde(default)]
    pub assets: Vec<UpdateAsset>,
    #[serde(default)]
    pub platform_asset: Option<UpdateAsset>,
    pub checked_at: u64,
    pub source: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StagedUpdate {
    pub version: String,
    pub asset_name: String,
    pub archive_path: String,
    pub staged_dir: String,
    pub staged_at: u64,
    pub ready: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct UpdateState {
    #[serde(default)]
    pub last_checked_at: Option<u64>,
    #[serde(default)]
    pub last_result: Option<UpdateCheckResult>,
    #[serde(default)]
    pub staged: Option<StagedUpdate>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateStatus {
    pub current_version: String,
    pub platform: String,
    pub install_dir: Option<String>,
    pub install_mode: String,
    pub can_self_upgrade: bool,
    pub auto_check: bool,
    pub last_checked_at: Option<u64>,
    pub last_result: Option<UpdateCheckResult>,
    pub staged: Option<StagedUpdate>,
    /// In-flight download progress: (received bytes, total bytes).
    pub download_progress: Option<(u64, u64)>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateDownloadResult {
    pub version: String,
    pub asset_name: String,
    pub archive_path: String,
    pub staged_dir: String,
    pub size: u64,
    pub sha256_verified: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateApplyResult {
    pub ok: bool,
    pub version: String,
    pub restarting: bool,
    pub install_dir: String,
    pub message: String,
}

pub const CURRENT_VERSION: &str = env!("CARGO_PKG_VERSION");

pub fn platform_id() -> String {
    match (std::env::consts::OS, std::env::consts::ARCH) {
        ("macos", "aarch64") => "darwin-arm64".into(),
        ("macos", "x86_64") => "darwin-x64".into(),
        ("linux", "x86_64") => "linux-x64".into(),
        ("linux", "aarch64") => "linux-arm64".into(),
        ("windows", "x86_64") => "win32-x64".into(),
        ("windows", "aarch64") => "win32-arm64".into(),
        (os, arch) => format!("{os}-{arch}"),
    }
}

pub fn status() -> UpdateStatus {
    let state = load_state();
    let install = update_apply::detect_install();
    let last_result = state
        .last_result
        .filter(|r| r.current_version == CURRENT_VERSION);
    let staged = state.staged.filter(staged_is_valid);
    UpdateStatus {
        current_version: CURRENT_VERSION.to_string(),
        platform: platform_id(),
        install_dir: install.install_dir.map(|p| p.display().to_string()),
        install_mode: install.mode,
        can_self_upgrade: install.can_self_upgrade,
        auto_check: load_settings().auto_check_updates,
        last_checked_at: state.last_checked_at,
        last_result,
        staged,
        download_progress: download_progress(),
    }
}

pub async fn check(force: bool) -> Result<UpdateCheckResult> {
    let state = load_state();
    if !force {
        if let Some(result) = state.last_result.as_ref() {
            let fresh = result.current_version == CURRENT_VERSION
                && state
                    .last_checked_at
                    .is_some_and(|at| now_ms().saturating_sub(at) < CHECK_TTL_MS);
            if fresh {
                return Ok(result.clone());
            }
        }
    }
    let result = fetch_latest().await?;
    save_check_result(&result)?;
    Ok(result)
}

pub async fn download(
    version: Option<String>,
    asset_name: Option<String>,
) -> Result<UpdateDownloadResult> {
    let mut result = check(false).await?;
    let wanted = version.unwrap_or_else(|| result.latest_version.clone());
    if result.latest_version != wanted {
        result = check(true).await?;
    }
    if result.latest_version != wanted {
        bail!("发布版本与请求版本不一致: latest={}", result.latest_version);
    }
    let asset = pick_asset(&result, asset_name.as_deref())?;
    validate_asset_name(&wanted)?;
    validate_asset_name(&asset.name)?;
    let dir = tnexus_home()
        .join("updates")
        .join("downloads")
        .join(&wanted);
    fs::create_dir_all(&dir)?;
    let archive = dir.join(&asset.name);
    let size = download_file(&asset.url, &archive).await?;
    let sha256_verified = verify_sha256(&asset, &archive).await?;
    let staged_dir = stage_archive(&wanted, &asset.name, &archive)?;
    let staged = StagedUpdate {
        version: wanted.clone(),
        asset_name: asset.name.clone(),
        archive_path: archive.display().to_string(),
        staged_dir: staged_dir.display().to_string(),
        staged_at: now_ms(),
        ready: true,
    };
    let mut state = load_state();
    state.staged = Some(staged);
    save_state(&state)?;
    Ok(UpdateDownloadResult {
        version: wanted,
        asset_name: asset.name,
        archive_path: archive.display().to_string(),
        staged_dir: staged_dir.display().to_string(),
        size,
        sha256_verified,
    })
}

pub fn apply(version: &str, restart: bool) -> Result<UpdateApplyResult> {
    let state = load_state();
    let staged = state
        .staged
        .filter(|s| s.version == version && staged_is_valid(s))
        .with_context(|| format!("未找到已下载的 {version} 升级包，请先下载更新"))?;
    update_apply::apply_staged(&staged, restart)
}

pub fn select_asset(assets: &[UpdateAsset], platform: &str) -> Option<UpdateAsset> {
    let tar = format!("t-nexus-ide-{platform}.tar.gz");
    let zip = format!("t-nexus-ide-{platform}.zip");
    assets
        .iter()
        .find(|a| a.name == tar || a.name == zip)
        .or_else(|| {
            assets.iter().find(|a| {
                a.name.contains(platform)
                    && (a.name.ends_with(".tar.gz") || a.name.ends_with(".zip"))
            })
        })
        .cloned()
}

fn pick_asset(result: &UpdateCheckResult, name: Option<&str>) -> Result<UpdateAsset> {
    if let Some(name) = name {
        return result
            .assets
            .iter()
            .find(|a| a.name == name)
            .cloned()
            .with_context(|| format!("发布资产不存在: {name}"));
    }
    result.platform_asset.clone().with_context(|| {
        format!(
            "当前平台 {} 没有可用的便携升级包，请打开 Release 页面下载",
            platform_id()
        )
    })
}

fn staged_is_valid(staged: &StagedUpdate) -> bool {
    staged.ready && update_apply::staged_layout_valid(Path::new(&staged.staged_dir))
}

pub(crate) fn state_path() -> std::path::PathBuf {
    tnexus_home().join("web-update-state.json")
}

pub(crate) fn load_state() -> UpdateState {
    fs::read_to_string(state_path())
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

pub(crate) fn save_state(state: &UpdateState) -> Result<()> {
    static TMP_SEQ: AtomicU64 = AtomicU64::new(0);
    let path = state_path();
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let seq = TMP_SEQ.fetch_add(1, Ordering::Relaxed);
    let tmp = path.with_extension(format!("json.{}.{seq}.tmp", std::process::id()));
    fs::write(&tmp, format!("{}\n", serde_json::to_string_pretty(state)?))?;
    fs::rename(&tmp, &path).with_context(|| format!("replace {}", path.display()))?;
    Ok(())
}

fn save_check_result(result: &UpdateCheckResult) -> Result<()> {
    let mut state = load_state();
    state.last_checked_at = Some(result.checked_at);
    state.last_result = Some(result.clone());
    save_state(&state)
}

pub fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(SystemTime::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn selects_platform_bundle_preferring_exact_archive() {
        let assets = vec![
            UpdateAsset {
                name: "t-nexus-ide-darwin-arm64.dmg".into(),
                url: "u1".into(),
                size: None,
                sha256_url: None,
            },
            UpdateAsset {
                name: "t-nexus-ide-darwin-arm64.tar.gz".into(),
                url: "u2".into(),
                size: None,
                sha256_url: None,
            },
        ];
        let picked = select_asset(&assets, "darwin-arm64").expect("asset");
        assert_eq!(picked.name, "t-nexus-ide-darwin-arm64.tar.gz");
        assert!(select_asset(&assets, "linux-x64").is_none());
    }
}
