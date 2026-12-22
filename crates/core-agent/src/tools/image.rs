use std::fs;
use std::path::PathBuf;

use anyhow::{bail, Result};
use serde_json::{json, Value};
use tnexus_checkpoint::CheckpointManager;
use tnexus_protocol::{AgentEventKind, LlmConfig};
use tokio_util::sync::CancellationToken;

use super::fs::generate_image_placeholder;
use crate::sandbox::resolve_multi_root;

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
    if let Some(saved) = try_provider_image(roots, session_id, args, config, cancel, emit).await {
        return Ok(saved);
    }
    if cancel.is_cancelled() {
        bail!("Cancelled");
    }
    generate_image_placeholder(roots, session_id, args, emit)
}

async fn try_provider_image<F>(
    roots: &[PathBuf],
    session_id: &str,
    args: &Value,
    config: &LlmConfig,
    cancel: &CancellationToken,
    emit: &mut F,
) -> Option<String>
where
    F: FnMut(AgentEventKind),
{
    if config.base_url.trim().is_empty() || config.api_key.trim().is_empty() {
        return None;
    }
    let prompt = args
        .get("prompt")
        .and_then(Value::as_str)
        .unwrap_or("image");
    let url = format!(
        "{}/images/generations",
        config.base_url.trim_end_matches('/')
    );
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(60))
        .build()
        .ok()?;
    let req = client.post(url).bearer_auth(&config.api_key).json(&json!({
        "prompt": prompt,
        "n": 1,
        "size": "1024x1024",
        "response_format": "b64_json"
    }));
    let resp = tokio::select! {
        _ = cancel.cancelled() => return None,
        res = req.send() => res.ok()?,
    };
    if !resp.status().is_success() {
        return None;
    }
    let body: Value = tokio::select! {
        _ = cancel.cancelled() => return None,
        res = resp.json() => res.ok()?,
    };
    let b64 = body.pointer("/data/0/b64_json").and_then(Value::as_str)?;
    let bytes = decode_base64(b64)?;
    let path = args
        .get("path")
        .and_then(Value::as_str)
        .unwrap_or("generated.png");
    let dest = if path.to_ascii_lowercase().ends_with(".png") {
        path.to_string()
    } else {
        format!("{path}.png")
    };
    write_png(roots, session_id, &dest, &bytes, emit).ok()
}

fn write_png<F>(
    roots: &[PathBuf],
    session_id: &str,
    rel: &str,
    bytes: &[u8],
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
    Ok(format!("Wrote image {rel} ({} bytes)", bytes.len()))
}

fn decode_base64(input: &str) -> Option<Vec<u8>> {
    fn val(c: u8) -> Option<u8> {
        match c {
            b'A'..=b'Z' => Some(c - b'A'),
            b'a'..=b'z' => Some(c - b'a' + 26),
            b'0'..=b'9' => Some(c - b'0' + 52),
            b'+' => Some(62),
            b'/' => Some(63),
            _ => None,
        }
    }
    let clean: Vec<u8> = input.bytes().filter(|b| !b.is_ascii_whitespace()).collect();
    let mut out = Vec::with_capacity(clean.len() / 4 * 3);
    for chunk in clean.chunks(4) {
        if chunk.len() < 2 {
            break;
        }
        let a = val(chunk[0])?;
        let b = val(chunk[1])?;
        out.push((a << 2) | (b >> 4));
        if chunk.len() > 2 && chunk[2] != b'=' {
            let c = val(chunk[2])?;
            out.push((b << 4) | (c >> 2));
            if chunk.len() > 3 && chunk[3] != b'=' {
                let d = val(chunk[3])?;
                out.push((c << 6) | d);
            }
        }
    }
    Some(out)
}
