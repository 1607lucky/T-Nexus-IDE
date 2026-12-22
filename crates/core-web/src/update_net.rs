use std::time::Duration;

use anyhow::{bail, Context, Result};
use reqwest::Client;
use serde_json::Value;

use crate::update::{
    now_ms, platform_id, select_asset, UpdateAsset, UpdateCheckResult, CURRENT_VERSION,
};

const CHECK_TIMEOUT: Duration = Duration::from_secs(15);
const DEFAULT_REPO: &str = "1607lucky/T-Nexus-IDE";
const DEFAULT_API_BASE: &str = "https://api.github.com";
const DEFAULT_WEB_BASE: &str = "https://github.com";

pub async fn fetch_latest() -> Result<UpdateCheckResult> {
    let repo = configured_repo();
    let api_base = env_or("TNEXUS_UPDATE_API_BASE", DEFAULT_API_BASE);
    let web_base = env_or("TNEXUS_UPDATE_WEB_BASE", DEFAULT_WEB_BASE);
    let url = format!(
        "{}/repos/{repo}/releases/latest",
        api_base.trim_end_matches('/')
    );
    let client = Client::builder()
        .connect_timeout(CHECK_TIMEOUT)
        .timeout(CHECK_TIMEOUT)
        .user_agent(format!("T-Nexus-IDE/{CURRENT_VERSION}"))
        .build()
        .context("build update http client")?;
    let resp = client
        .get(&url)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .with_context(|| format!("请求发布接口失败: {url}"))?;
    if resp.status().is_success() {
        let data: Value = resp.json().await.context("解析发布接口响应失败")?;
        return parse_release_json(data, "github-api");
    }
    let api_status = resp.status();
    let fallback = format!("{}/{repo}/releases/latest", web_base.trim_end_matches('/'));
    let page = client
        .get(&fallback)
        .send()
        .await
        .with_context(|| format!("请求发布接口失败 (HTTP {api_status})，备用检查也失败"))?;
    let page_status = page.status();
    if !page_status.is_success() {
        if page_status == reqwest::StatusCode::NOT_FOUND {
            bail!("发布仓库 {repo} 尚未发布 Release（GitHub API HTTP {api_status}）");
        }
        bail!("发布仓库 {repo} 检查失败（GitHub API HTTP {api_status}，页面 HTTP {page_status}）");
    }
    let final_url = page.url().to_string();
    let latest = extract_tag_from_url(&final_url).with_context(|| {
        format!("发布仓库 {repo} 无法解析最新版本（GitHub API HTTP {api_status}）")
    })?;
    let assets = synthesize_assets(&repo, &web_base, &latest);
    Ok(build_result(
        latest,
        final_url.clone(),
        None,
        String::new(),
        assets,
        "github-fallback",
    ))
}

pub fn parse_release_json(data: Value, source: &str) -> Result<UpdateCheckResult> {
    let latest = data
        .get("tag_name")
        .and_then(Value::as_str)
        .context("发布响应缺少 tag_name")?
        .to_string();
    let release_url = data
        .get("html_url")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    let published_at = data
        .get("published_at")
        .and_then(Value::as_str)
        .map(ToOwned::to_owned);
    let notes = data
        .get("body")
        .and_then(Value::as_str)
        .unwrap_or_default()
        .to_string();
    let assets = parse_assets(&data);
    Ok(build_result(
        latest,
        release_url,
        published_at,
        notes,
        assets,
        source,
    ))
}

fn parse_assets(data: &Value) -> Vec<UpdateAsset> {
    let Some(items) = data.get("assets").and_then(Value::as_array) else {
        return Vec::new();
    };
    let mut raw: Vec<(String, String, Option<u64>)> = Vec::new();
    for item in items {
        let Some(name) = item.get("name").and_then(Value::as_str) else {
            continue;
        };
        let Some(url) = item.get("browser_download_url").and_then(Value::as_str) else {
            continue;
        };
        let size = item.get("size").and_then(Value::as_u64);
        raw.push((name.to_string(), url.to_string(), size));
    }
    let mut assets = Vec::new();
    for (name, url, size) in &raw {
        if name.ends_with(".sha256") {
            continue;
        }
        let sha_name = format!("{name}.sha256");
        let sha256_url = raw
            .iter()
            .find(|(other, _, _)| other == &sha_name)
            .map(|(_, url, _)| url.clone());
        assets.push(UpdateAsset {
            name: name.clone(),
            url: url.clone(),
            size: *size,
            sha256_url,
        });
    }
    assets
}

fn build_result(
    latest_version: String,
    release_url: String,
    published_at: Option<String>,
    notes: String,
    assets: Vec<UpdateAsset>,
    source: &str,
) -> UpdateCheckResult {
    let platform_asset = select_asset(&assets, &platform_id());
    UpdateCheckResult {
        current_version: CURRENT_VERSION.to_string(),
        has_update: crate::update_semver::is_newer(&latest_version, CURRENT_VERSION),
        latest_version,
        release_url,
        published_at,
        notes,
        assets,
        platform_asset,
        checked_at: now_ms(),
        source: source.to_string(),
    }
}

fn synthesize_assets(repo: &str, web_base: &str, tag: &str) -> Vec<UpdateAsset> {
    let base = web_base.trim_end_matches('/');
    let platform = platform_id();
    let ext = if platform.starts_with("win32") {
        "zip"
    } else {
        "tar.gz"
    };
    let name = format!("t-nexus-ide-{platform}.{ext}");
    let url = format!("{base}/{repo}/releases/download/{tag}/{name}");
    vec![UpdateAsset {
        name,
        url: url.clone(),
        size: None,
        sha256_url: Some(format!("{url}.sha256")),
    }]
}

fn extract_tag_from_url(url: &str) -> Option<String> {
    let marker = "/releases/tag/";
    let idx = url.find(marker)?;
    let raw = &url[idx + marker.len()..];
    let tag = raw
        .split(['?', '#'])
        .next()
        .unwrap_or("")
        .trim_end_matches('/');
    if tag.is_empty() {
        None
    } else {
        Some(tag.to_string())
    }
}

pub fn apply_download_prefix(url: &str) -> String {
    match std::env::var("TNEXUS_UPDATE_DOWNLOAD_PREFIX") {
        Ok(prefix) if !prefix.trim().is_empty() => {
            format!("{}/{}", prefix.trim().trim_end_matches('/'), url)
        }
        _ => url.to_string(),
    }
}

fn configured_repo() -> String {
    if let Ok(value) = std::env::var("TNEXUS_UPDATE_REPO") {
        let trimmed = value.trim().trim_matches('/').to_string();
        if !trimmed.is_empty() {
            return trimmed;
        }
    }
    let from_settings = crate::settings::load_settings()
        .update_repo
        .trim()
        .trim_matches('/')
        .to_string();
    if from_settings.is_empty() {
        DEFAULT_REPO.to_string()
    } else {
        from_settings
    }
}

fn env_or(key: &str, fallback: &str) -> String {
    std::env::var(key)
        .ok()
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
        .unwrap_or_else(|| fallback.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_tag_from_release_redirect_url() {
        let tag = extract_tag_from_url("https://github.com/o/r/releases/tag/v0.2.0");
        assert_eq!(tag.as_deref(), Some("v0.2.0"));
        let with_query = extract_tag_from_url("https://github.com/o/r/releases/tag/v0.2.1?ref=x#a");
        assert_eq!(with_query.as_deref(), Some("v0.2.1"));
        assert!(extract_tag_from_url("https://github.com/o/r/releases/latest").is_none());
    }

    #[test]
    fn synthesizes_platform_asset_from_release_tag() {
        let assets = synthesize_assets("o/r", "https://github.com", "v1.2.3");
        assert_eq!(assets.len(), 1);
        assert!(assets[0].name.starts_with("t-nexus-ide-"));
        assert!(assets[0]
            .url
            .ends_with(&format!("o/r/releases/download/v1.2.3/{}", assets[0].name)));
        assert!(assets[0]
            .sha256_url
            .as_deref()
            .is_some_and(|u| u.ends_with(".sha256")));
    }

    #[test]
    fn parses_release_json_assets_and_checksum_link() {
        let data: Value = serde_json::from_str(
            r#"{
              "tag_name": "v9.9.9",
              "html_url": "https://example.test/release",
              "body": "notes",
              "assets": [
                {"name":"t-nexus-ide-darwin-arm64.tar.gz","browser_download_url":"https://x/a","size":123},
                {"name":"t-nexus-ide-darwin-arm64.tar.gz.sha256","browser_download_url":"https://x/a.sha256"}
              ]
            }"#,
        )
        .expect("json");
        let parsed = parse_release_json(data, "github-api").expect("release");
        assert_eq!(parsed.latest_version, "v9.9.9");
        assert!(parsed.has_update);
        assert_eq!(parsed.assets.len(), 1);
        assert_eq!(
            parsed.assets[0].sha256_url.as_deref(),
            Some("https://x/a.sha256")
        );
    }
}
