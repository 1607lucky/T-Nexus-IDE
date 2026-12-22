use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::Duration;

use anyhow::{bail, Context, Result};
use futures_util::StreamExt;
use reqwest::Client;
use sha2::{Digest, Sha256};

use crate::paths::tnexus_home;
use crate::update::UpdateAsset;
use crate::update_apply::staged_layout_valid;
use crate::update_net::apply_download_prefix;

const CONNECT_TIMEOUT: Duration = Duration::from_secs(15);
const DOWNLOAD_TIMEOUT: Duration = Duration::from_secs(600);
const CHECKSUM_TIMEOUT: Duration = Duration::from_secs(15);
const MAX_DOWNLOAD_BYTES: u64 = 512 * 1024 * 1024;

pub fn validate_asset_name(name: &str) -> Result<()> {
    if name.is_empty() || name.contains('/') || name.contains('\\') || name.contains("..") {
        bail!("非法的升级包文件名: {name}");
    }
    Ok(())
}

/// Global download progress (bytes received / total), reported via
/// `/api/update/status` while a download is in flight.
static PROGRESS_RECEIVED: AtomicU64 = AtomicU64::new(0);
static PROGRESS_TOTAL: AtomicU64 = AtomicU64::new(0);
static PROGRESS_ACTIVE: AtomicBool = AtomicBool::new(false);

pub fn download_progress() -> Option<(u64, u64)> {
    if !PROGRESS_ACTIVE.load(Ordering::Relaxed) {
        return None;
    }
    Some((
        PROGRESS_RECEIVED.load(Ordering::Relaxed),
        PROGRESS_TOTAL.load(Ordering::Relaxed),
    ))
}

pub async fn download_file(raw_url: &str, dest: &Path) -> Result<u64> {
    let url = apply_download_prefix(raw_url);
    let client = http_client(DOWNLOAD_TIMEOUT)?;
    let resp = client
        .get(&url)
        .send()
        .await
        .with_context(|| format!("下载升级包失败: {url}"))?;
    if !resp.status().is_success() {
        bail!("下载升级包失败: HTTP {}", resp.status());
    }
    let content_length = resp.content_length().unwrap_or(0);
    if content_length > MAX_DOWNLOAD_BYTES {
        bail!(
            "升级包超过大小限制 ({} MB)",
            MAX_DOWNLOAD_BYTES / 1024 / 1024
        );
    }
    PROGRESS_TOTAL.store(content_length, Ordering::Relaxed);
    PROGRESS_RECEIVED.store(0, Ordering::Relaxed);
    PROGRESS_ACTIVE.store(true, Ordering::Relaxed);
    let result = download_to_file(resp, dest, content_length).await;
    PROGRESS_ACTIVE.store(false, Ordering::Relaxed);
    result
}

async fn download_to_file(
    resp: reqwest::Response,
    dest: &Path,
    content_length: u64,
) -> Result<u64> {
    let part = dest.with_extension("part");
    let mut file = fs::File::create(&part).with_context(|| format!("create {}", part.display()))?;
    let mut stream = resp.bytes_stream();
    let mut total: u64 = 0;
    while let Some(chunk) = stream.next().await {
        let bytes = chunk.context("读取升级包数据失败")?;
        total += bytes.len() as u64;
        if total > MAX_DOWNLOAD_BYTES {
            drop(file);
            let _ = fs::remove_file(&part);
            bail!(
                "升级包超过大小限制 ({} MB)",
                MAX_DOWNLOAD_BYTES / 1024 / 1024
            );
        }
        file.write_all(&bytes).context("写入升级包失败")?;
        PROGRESS_RECEIVED.store(total, Ordering::Relaxed);
        if content_length == 0 {
            PROGRESS_TOTAL.store(total, Ordering::Relaxed);
        }
    }
    file.flush()?;
    drop(file);
    fs::rename(&part, dest).with_context(|| format!("rename {}", dest.display()))?;
    Ok(total)
}

pub async fn verify_sha256(asset: &UpdateAsset, archive: &Path) -> Result<bool> {
    let Some(raw_sha_url) = asset.sha256_url.as_deref() else {
        return Ok(false);
    };
    let url = apply_download_prefix(raw_sha_url);
    let client = http_client(CHECKSUM_TIMEOUT)?;
    let resp = client
        .get(&url)
        .send()
        .await
        .with_context(|| format!("下载校验文件失败: {url}"))?;
    if !resp.status().is_success() {
        return Ok(false);
    }
    let text = resp.text().await.context("读取校验文件失败")?;
    let expected = text
        .split_whitespace()
        .next()
        .unwrap_or("")
        .to_ascii_lowercase();
    if expected.len() != 64 {
        return Ok(false);
    }
    let path = archive.to_path_buf();
    let actual = tokio::task::spawn_blocking(move || file_sha256(&path))
        .await
        .context("checksum task join failed")??;
    if actual != expected {
        let _ = fs::remove_file(archive);
        bail!("升级包 SHA-256 校验失败");
    }
    Ok(true)
}

pub fn stage_archive(version: &str, asset_name: &str, archive: &Path) -> Result<PathBuf> {
    validate_asset_name(version)?;
    validate_asset_name(asset_name)?;
    let staged_root = tnexus_home().join("updates").join("staged");
    fs::create_dir_all(&staged_root)?;
    let staged_dir = staged_root.join(version);
    let temp_dir = staged_root.join(format!(".extract-{version}-{}", std::process::id()));
    let _ = fs::remove_dir_all(&temp_dir);
    let _ = fs::remove_dir_all(&staged_dir);
    extract_archive(asset_name, archive, &temp_dir)?;
    let extracted_root = single_child_dir(&temp_dir).unwrap_or_else(|| temp_dir.clone());
    if extracted_root == temp_dir {
        fs::rename(&temp_dir, &staged_dir).context("move staged update into place")?;
    } else {
        fs::rename(&extracted_root, &staged_dir).context("move staged update into place")?;
        let _ = fs::remove_dir_all(&temp_dir);
    }
    if !staged_layout_valid(&staged_dir) {
        let _ = fs::remove_dir_all(&staged_dir);
        bail!("升级包缺少 bin/tnexus-web 或 bin/tnexus-daemon");
    }
    Ok(staged_dir)
}

fn http_client(timeout: Duration) -> Result<Client> {
    Client::builder()
        .connect_timeout(CONNECT_TIMEOUT)
        .timeout(timeout)
        .user_agent(format!("T-Nexus-IDE/{}", crate::update::CURRENT_VERSION))
        .build()
        .context("build update http client")
}

fn file_sha256(path: &Path) -> Result<String> {
    let mut file = fs::File::open(path).with_context(|| format!("open {}", path.display()))?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 64 * 1024];
    loop {
        let n = std::io::Read::read(&mut file, &mut buf).context("read archive for sha256")?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
    }
    Ok(format!("{:x}", hasher.finalize()))
}

fn single_child_dir(dir: &Path) -> Option<PathBuf> {
    let mut entries = fs::read_dir(dir).ok()?.flatten();
    let first = entries.next()?;
    if entries.next().is_some() {
        return None;
    }
    let path = first.path();
    if path.is_dir() {
        Some(path)
    } else {
        None
    }
}

fn extract_archive(asset_name: &str, archive: &Path, dest: &Path) -> Result<()> {
    fs::create_dir_all(dest)?;
    let output = if asset_name.ends_with(".tar.gz") || asset_name.ends_with(".tgz") {
        Command::new("tar")
            .arg("-xzf")
            .arg(archive)
            .arg("-C")
            .arg(dest)
            .output()
            .context("run tar")?
    } else if asset_name.ends_with(".zip") {
        extract_zip(archive, dest)?
    } else {
        bail!("不支持的升级包格式: {asset_name}");
    };
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        bail!("解压升级包失败: {}", stderr.trim());
    }
    Ok(())
}

#[cfg(not(windows))]
fn extract_zip(archive: &Path, dest: &Path) -> Result<std::process::Output> {
    Command::new("unzip")
        .arg("-q")
        .arg("-o")
        .arg(archive)
        .arg("-d")
        .arg(dest)
        .output()
        .context("run unzip")
}

#[cfg(windows)]
fn extract_zip(archive: &Path, dest: &Path) -> Result<std::process::Output> {
    let script = format!(
        "Expand-Archive -LiteralPath '{}' -DestinationPath '{}' -Force",
        ps_escape(&archive.display().to_string()),
        ps_escape(&dest.display().to_string())
    );
    Command::new("powershell")
        .args(["-NoProfile", "-Command", &script])
        .output()
        .context("run powershell Expand-Archive")
}

#[cfg(windows)]
fn ps_escape(value: &str) -> String {
    value.replace('\'', "''")
}
