use std::fs;
use std::path::PathBuf;
use std::time::Duration;

use anyhow::{bail, Context, Result};
use base64::Engine;
use serde_json::{json, Value};
use tnexus_checkpoint::CheckpointManager;
use tnexus_protocol::{AgentEventKind, LlmConfig};
use tokio_util::sync::CancellationToken;

use crate::sandbox::resolve_multi_root;

struct ImageGenReq<'a> {
    base_url: &'a str,
    model: &'a str,
    prompt: &'a str,
    size: &'a str,
    config: &'a LlmConfig,
}

const IMAGE_TIMEOUT: Duration = Duration::from_secs(120);

pub async fn generate_image<F>(
    roots: &[PathBuf],
    session_id: &str,
    args: &Value,
    config: &LlmConfig,
    cancel: &CancellationToken,
    emit: &mut F,
) -> Result<String>
where
    F: FnMut(AgentEventKind),
{
    if cancel.is_cancelled() {
        bail!("Cancelled");
    }
    let base_url = config.base_url.trim().trim_end_matches('/');
    if base_url.is_empty() {
        bail!("未配置 API Base URL，无法调用 AI 生图接口。请在「设置 → 模型」中配置服务商。");
    }
    let model = config.model.trim().to_string();
    if model.is_empty() || model == "mock" {
        bail!("当前模型不支持 AI 生图，请在对话框模型列表中切换为支持生图的模型。");
    }
    let prompt = args
        .get("prompt")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .context("prompt is required for generate_image")?;
    let size = args
        .get("size")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("1024x1024");
    let raw_path = args
        .get("path")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("generated.png");

    let client = build_client(config)?;
    let img_req = ImageGenReq {
        base_url,
        model: &model,
        prompt,
        size,
        config,
    };
    let (bytes, ext) = match try_images_endpoint(&client, &img_req, cancel).await {
        Ok(img) => img,
        Err(first_err) => {
            if cancel.is_cancelled() {
                bail!("Cancelled");
            }
            match try_chat_image_endpoint(&client, &img_req, cancel).await {
                Ok(img) => img,
                Err(second_err) => {
                    bail!(
                        "AI 生图失败（模型 `{model}`）：\n- /images/generations: {first_err:#}\n- /chat/completions: {second_err:#}\n请确认当前所选模型支持图片生成。"
                    );
                }
            }
        }
    };

    let dest = normalize_output_path(raw_path, ext);
    write_image(roots, session_id, &dest, &bytes, &model, emit)
}

fn build_client(config: &LlmConfig) -> Result<reqwest::Client> {
    let mut builder = reqwest::Client::builder().timeout(IMAGE_TIMEOUT);
    if let Some(proxy) = config
        .proxy_url
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        builder = builder.proxy(reqwest::Proxy::all(proxy).context("Invalid proxy_url")?);
    }
    builder.build().context("Failed to build HTTP client")
}

fn apply_auth_headers(
    mut req: reqwest::RequestBuilder,
    config: &LlmConfig,
) -> reqwest::RequestBuilder {
    if !config.api_key.trim().is_empty() {
        req = req.bearer_auth(config.api_key.trim());
    }
    if let Some(headers) = &config.extra_headers {
        for (k, v) in headers {
            req = req.header(k.as_str(), v.as_str());
        }
    }
    req
}

async fn try_images_endpoint(
    client: &reqwest::Client,
    img_req: &ImageGenReq<'_>,
    cancel: &CancellationToken,
) -> Result<(Vec<u8>, &'static str)> {
    let url = format!("{}/images/generations", img_req.base_url);
    let req = apply_auth_headers(client.post(&url), img_req.config).json(&json!({
        "model": img_req.model,
        "prompt": img_req.prompt,
        "n": 1,
        "size": img_req.size
    }));
    let resp = send_cancellable(req, cancel).await?;
    let status = resp.status();
    let text = read_text_cancellable(resp, cancel).await?;
    if !status.is_success() {
        bail!("HTTP {status}: {}", clip_err(&text));
    }
    let body: Value =
        serde_json::from_str(&text).context("Invalid JSON from /images/generations")?;
    if let Some(b64) = body.pointer("/data/0/b64_json").and_then(Value::as_str) {
        let bytes = decode_b64(b64)?;
        return Ok((bytes.clone(), detect_ext(&bytes)));
    }
    if let Some(img_url) = body.pointer("/data/0/url").and_then(Value::as_str) {
        return fetch_image_ref(client, img_url, cancel).await;
    }
    bail!("响应中未找到 data[0].b64_json 或 data[0].url")
}

async fn try_chat_image_endpoint(
    client: &reqwest::Client,
    img_req: &ImageGenReq<'_>,
    cancel: &CancellationToken,
) -> Result<(Vec<u8>, &'static str)> {
    let url = format!("{}/chat/completions", img_req.base_url);
    let req = apply_auth_headers(client.post(&url), img_req.config).json(&json!({
        "model": img_req.model,
        "modalities": ["image", "text"],
        "messages": [{ "role": "user", "content": img_req.prompt }],
        "stream": false
    }));
    let resp = send_cancellable(req, cancel).await?;
    let status = resp.status();
    let text = read_text_cancellable(resp, cancel).await?;
    if !status.is_success() {
        bail!("HTTP {status}: {}", clip_err(&text));
    }
    let body: Value = serde_json::from_str(&text).context("Invalid JSON from /chat/completions")?;
    if let Some(img_ref) = extract_chat_image_ref(&body) {
        return fetch_image_ref(client, &img_ref, cancel).await;
    }
    bail!("聊天响应中未包含图片数据")
}

async fn fetch_image_ref(
    client: &reqwest::Client,
    img_ref: &str,
    cancel: &CancellationToken,
) -> Result<(Vec<u8>, &'static str)> {
    if let Some(b64) = strip_data_url_b64(img_ref) {
        let bytes = decode_b64(b64)?;
        return Ok((bytes.clone(), detect_ext(&bytes)));
    }
    if img_ref.starts_with("http://") || img_ref.starts_with("https://") {
        let resp = send_cancellable(client.get(img_ref), cancel).await?;
        if !resp.status().is_success() {
            bail!("下载生成图片失败: HTTP {}", resp.status());
        }
        let bytes = tokio::select! {
            _ = cancel.cancelled() => bail!("Cancelled"),
            res = resp.bytes() => res.context("读取图片字节失败")?.to_vec(),
        };
        if bytes.is_empty() {
            bail!("下载到的图片为空");
        }
        return Ok((bytes.clone(), detect_ext(&bytes)));
    }
    let bytes = decode_b64(img_ref)?;
    Ok((bytes.clone(), detect_ext(&bytes)))
}

async fn send_cancellable(
    req: reqwest::RequestBuilder,
    cancel: &CancellationToken,
) -> Result<reqwest::Response> {
    tokio::select! {
        _ = cancel.cancelled() => bail!("Cancelled"),
        res = req.send() => res.context("请求生图接口失败"),
    }
}

async fn read_text_cancellable(
    resp: reqwest::Response,
    cancel: &CancellationToken,
) -> Result<String> {
    tokio::select! {
        _ = cancel.cancelled() => bail!("Cancelled"),
        res = resp.text() => res.context("读取响应体失败"),
    }
}

pub(crate) fn extract_chat_image_ref(body: &Value) -> Option<String> {
    let msg = body.pointer("/choices/0/message")?;
    if let Some(url) = msg
        .pointer("/images/0/image_url/url")
        .or_else(|| msg.pointer("/images/0/url"))
        .and_then(Value::as_str)
    {
        return Some(url.to_string());
    }
    if let Some(parts) = msg.get("content").and_then(Value::as_array) {
        for part in parts {
            if let Some(url) = part
                .pointer("/image_url/url")
                .or_else(|| part.get("url"))
                .and_then(Value::as_str)
            {
                return Some(url.to_string());
            }
        }
    }
    let text = msg.get("content").and_then(Value::as_str)?;
    extract_data_url_from_text(text)
}

fn extract_data_url_from_text(text: &str) -> Option<String> {
    let start = text.find("data:image/")?;
    let rest = &text[start..];
    let end = rest
        .find(|c: char| c.is_whitespace() || matches!(c, ')' | '"' | '\'' | '>'))
        .unwrap_or(rest.len());
    let candidate = &rest[..end];
    candidate
        .contains(";base64,")
        .then(|| candidate.to_string())
}

fn strip_data_url_b64(raw: &str) -> Option<&str> {
    let rest = raw.trim().strip_prefix("data:image/")?;
    let (_, b64) = rest.split_once(";base64,")?;
    Some(b64)
}

fn decode_b64(raw: &str) -> Result<Vec<u8>> {
    let clean: String = raw.chars().filter(|c| !c.is_whitespace()).collect();
    base64::engine::general_purpose::STANDARD
        .decode(clean)
        .context("解码图片 Base64 数据失败")
}

fn detect_ext(bytes: &[u8]) -> &'static str {
    if bytes.starts_with(&[0x89, b'P', b'N', b'G']) {
        "png"
    } else if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        "jpg"
    } else if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        "webp"
    } else {
        "png"
    }
}

fn normalize_output_path(raw: &str, ext: &str) -> String {
    let lower = raw.to_ascii_lowercase();
    if lower.ends_with(".png")
        || lower.ends_with(".jpg")
        || lower.ends_with(".jpeg")
        || lower.ends_with(".webp")
    {
        raw.to_string()
    } else {
        format!("{raw}.{ext}")
    }
}

fn write_image<F>(
    roots: &[PathBuf],
    session_id: &str,
    rel: &str,
    bytes: &[u8],
    model: &str,
    emit: &mut F,
) -> Result<String>
where
    F: FnMut(AgentEventKind),
{
    let (workspace_root, target, inner) = resolve_multi_root(roots, rel)?;
    let existed = target.exists();
    let cp = CheckpointManager::create_snapshot(
        workspace_root,
        session_id,
        &format!("Write {rel}"),
        &[inner],
    )?;
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent)?;
    }
    fs::write(&target, bytes)?;
    emit(AgentEventKind::CheckpointCreated {
        checkpoint_id: cp.id.clone(),
        summary: cp.summary,
        file_path: Some(rel.to_string()),
        action: Some(if existed { "modify" } else { "create" }.into()),
        insertions: None,
        deletions: None,
    });
    Ok(format!(
        "Wrote image {rel} ({} bytes) using model `{model}`",
        bytes.len()
    ))
}

fn clip_err(raw: &str) -> String {
    let trimmed = raw.trim();
    let prefix: String = trimmed.chars().take(240).collect();
    if trimmed.chars().count() > 240 {
        format!("{prefix}…")
    } else {
        prefix
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_images_from_chat_and_markdown_data_urls() {
        let openrouter = json!({
            "choices": [{
                "message": {
                    "images": [{ "image_url": { "url": "data:image/png;base64,iVBORw0KGgo=" } }]
                }
            }]
        });
        assert_eq!(
            extract_chat_image_ref(&openrouter).as_deref(),
            Some("data:image/png;base64,iVBORw0KGgo=")
        );

        let markdown = json!({
            "choices": [{
                "message": {
                    "content": "Here is your image:\n![tree](data:image/jpeg;base64,/9j/4AAQ)"
                }
            }]
        });
        assert_eq!(
            extract_chat_image_ref(&markdown).as_deref(),
            Some("data:image/jpeg;base64,/9j/4AAQ")
        );
    }

    #[test]
    fn detects_magic_bytes_and_normalizes_paths() {
        assert_eq!(detect_ext(&[0x89, b'P', b'N', b'G', 0x0D]), "png");
        assert_eq!(detect_ext(&[0xFF, 0xD8, 0xFF, 0xE0]), "jpg");
        assert_eq!(normalize_output_path("tree", "png"), "tree.png");
        assert_eq!(normalize_output_path("tree.webp", "png"), "tree.webp");
    }
}
