//! Provider-probed model metadata cache (`~/.t-nexus/web-model-limits.json`).
//!
//! Captures `context_length` / `max_model_len` / `input_token_limit` returned
//! by OpenAI-compatible `/models` endpoints so users never need to configure
//! per-model context windows manually.

use std::collections::HashMap;
use std::fs;
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};

use serde_json::Value;
use tnexus_protocol::{resolve_context_window, ResolvedContextWindow};

use crate::paths::tnexus_home;
use crate::settings::WebSettings;

const FILE_NAME: &str = "web-model-limits.json";
const MODELS_FILE_NAME: &str = "web-probed-models.json";
const MIN_LIMIT: u64 = 2_048;
const MAX_LIMIT: u64 = 10_000_000;

fn meta_lock() -> &'static Mutex<()> {
    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| Mutex::new(()))
}

fn probed_urls() -> &'static Mutex<std::collections::HashSet<String>> {
    static SET: OnceLock<Mutex<std::collections::HashSet<String>>> = OnceLock::new();
    SET.get_or_init(|| Mutex::new(std::collections::HashSet::new()))
}

fn next_seq() -> u64 {
    static SEQ: AtomicU64 = AtomicU64::new(0);
    SEQ.fetch_add(1, Ordering::Relaxed)
}

pub fn effective_context_window(settings: &WebSettings) -> ResolvedContextWindow {
    let probed = lookup_probed_limit(&settings.model);
    resolve_context_window(&settings.model, settings.context_window_tokens, probed)
}

pub fn model_max_context_window(settings: &WebSettings) -> ResolvedContextWindow {
    let probed = lookup_probed_limit(&settings.model);
    resolve_context_window(&settings.model, None, probed)
}

pub fn lookup_probed_limit(model: &str) -> Option<u64> {
    let _guard = meta_lock().lock();
    lookup_in(&tnexus_home(), model)
}

pub fn record_probed_limits(limits: &HashMap<String, u64>) {
    if limits.is_empty() {
        return;
    }
    let _guard = meta_lock().lock();
    let _ = merge_limits_in(&tnexus_home(), limits);
}

pub fn record_single_limit(model: &str, tokens: u64) {
    let key = model.trim();
    if key.is_empty() || !(MIN_LIMIT..=MAX_LIMIT).contains(&tokens) {
        return;
    }
    let mut map = HashMap::new();
    map.insert(key.to_string(), tokens);
    record_probed_limits(&map);
}

pub fn get_models_message(events: &tokio::sync::broadcast::Sender<Value>) -> Value {
    let settings = crate::settings::load_settings();
    maybe_probe_models_bg(&settings, events.clone());
    crate::context::models_message()
}

pub fn effective_models(settings: &WebSettings) -> Vec<String> {
    let probed = lookup_probed_models(&settings.base_url);
    if !probed.is_empty() {
        let mut out = probed;
        let active = settings.model.trim();
        if !active.is_empty() && !out.iter().any(|m| m == active) {
            out.insert(0, active.to_string());
        }
        return out;
    }
    settings.models.clone()
}

pub fn lookup_probed_models(base_url: &str) -> Vec<String> {
    let key = normalize_base_url(base_url);
    if key.is_empty() {
        return Vec::new();
    }
    let _guard = meta_lock().lock();
    read_models_in(&tnexus_home())
        .remove(&key)
        .unwrap_or_default()
}

pub fn record_probed_models(base_url: &str, ids: &[String]) {
    let key = normalize_base_url(base_url);
    if key.is_empty() || ids.is_empty() {
        return;
    }
    let _guard = meta_lock().lock();
    let _ = write_models_in(&tnexus_home(), &key, ids);
}

/// Extracts unique model IDs from a `/v1/models` JSON payload.
pub fn extract_model_ids(body: &Value) -> Vec<String> {
    let items = body
        .get("data")
        .and_then(Value::as_array)
        .or_else(|| body.get("models").and_then(Value::as_array))
        .or_else(|| body.as_array());
    let Some(items) = items else {
        return Vec::new();
    };
    let mut seen = std::collections::HashSet::new();
    let mut out = Vec::new();
    for item in items {
        let Some(id) = item
            .get("id")
            .or_else(|| item.get("name"))
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
        else {
            continue;
        };
        if seen.insert(id.to_string()) {
            out.push(id.to_string());
        }
    }
    out
}

/// Spawns a one-shot background probe against `{base_url}/models` for URLs not
/// yet probed in this process, refreshing both model list and context limits.
pub fn maybe_probe_models_bg(
    settings: &WebSettings,
    events: tokio::sync::broadcast::Sender<Value>,
) {
    let base = normalize_base_url(&settings.base_url);
    if base.is_empty() {
        return;
    }
    let should_run = probed_urls()
        .lock()
        .map(|mut set| set.insert(base.clone()))
        .unwrap_or(false);
    if !should_run {
        return;
    }
    let api_key = settings.api_key.trim().to_string();
    let proxy_url = settings.proxy_url.trim().to_string();
    tokio::spawn(async move {
        if probe_and_cache(&base, &api_key, &proxy_url).await {
            let _ = events.send(crate::context::models_message());
        }
    });
}

async fn probe_and_cache(base: &str, api_key: &str, proxy_url: &str) -> bool {
    let mut builder = reqwest::Client::builder().timeout(std::time::Duration::from_secs(8));
    if !proxy_url.is_empty() {
        if let Ok(proxy) = reqwest::Proxy::all(proxy_url) {
            builder = builder.proxy(proxy);
        }
    }
    let Ok(client) = builder.build() else {
        return false;
    };
    let url = if base.ends_with("/models") {
        base.to_string()
    } else {
        format!("{base}/models")
    };
    let mut req = client.get(&url);
    if !api_key.is_empty() {
        req = req.bearer_auth(api_key).header("x-api-key", api_key);
    }
    let Ok(resp) = req.send().await else {
        return false;
    };
    if !resp.status().is_success() {
        return false;
    }
    let Ok(json) = resp.json::<Value>().await else {
        return false;
    };
    let ids = extract_model_ids(&json);
    let limits = extract_model_limits(&json);
    let updated = !ids.is_empty() || !limits.is_empty();
    record_probed_models(base, &ids);
    record_probed_limits(&limits);
    updated
}

fn normalize_base_url(raw: &str) -> String {
    raw.trim().trim_end_matches('/').to_string()
}

fn read_models_in(dir: &Path) -> HashMap<String, Vec<String>> {
    fs::read_to_string(dir.join(MODELS_FILE_NAME))
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

fn write_models_in(dir: &Path, base_url: &str, ids: &[String]) -> anyhow::Result<()> {
    let mut current = read_models_in(dir);
    current.insert(base_url.to_string(), ids.to_vec());
    fs::create_dir_all(dir)?;
    let tmp = dir.join(format!(
        ".{MODELS_FILE_NAME}.{}.{}.tmp",
        std::process::id(),
        next_seq()
    ));
    fs::write(
        &tmp,
        format!("{}\n", serde_json::to_string_pretty(&current)?),
    )?;
    fs::rename(&tmp, dir.join(MODELS_FILE_NAME))?;
    Ok(())
}

/// Extracts `model_id -> context_window_tokens` from a `/v1/models` JSON payload.
pub fn extract_model_limits(body: &Value) -> HashMap<String, u64> {
    let mut out = HashMap::new();
    let items = body
        .get("data")
        .and_then(Value::as_array)
        .or_else(|| body.get("models").and_then(Value::as_array))
        .or_else(|| body.as_array());
    let Some(items) = items else {
        return out;
    };
    for item in items {
        let Some(id) = item
            .get("id")
            .or_else(|| item.get("name"))
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
        else {
            continue;
        };
        if let Some(limit) = extract_limit_field(item) {
            out.insert(id.to_string(), limit);
        }
    }
    out
}

fn extract_limit_field(item: &Value) -> Option<u64> {
    const KEYS: &[&str] = &[
        "context_length",
        "context_window",
        "max_model_len",
        "input_token_limit",
        "max_context_tokens",
        "max_input_tokens",
    ];
    for key in KEYS {
        if let Some(n) = item.get(*key).and_then(parse_u64_value) {
            return Some(n);
        }
    }
    item.get("top_provider")
        .and_then(|tp| tp.get("context_length"))
        .and_then(parse_u64_value)
}

fn parse_u64_value(v: &Value) -> Option<u64> {
    let n = v
        .as_u64()
        .or_else(|| v.as_str().and_then(|s| s.trim().parse::<u64>().ok()))?;
    (MIN_LIMIT..=MAX_LIMIT).contains(&n).then_some(n)
}

fn lookup_in(dir: &Path, model: &str) -> Option<u64> {
    let trimmed = model.trim();
    if trimmed.is_empty() {
        return None;
    }
    let map = read_limits_in(dir);
    if let Some(&v) = map.get(trimmed) {
        return Some(v);
    }
    let lower = trimmed.to_ascii_lowercase();
    let bare = lower.rsplit('/').next().unwrap_or(&lower);
    map.iter()
        .find(|(k, _)| {
            let kl = k.to_ascii_lowercase();
            kl == lower || kl.rsplit('/').next().unwrap_or(&kl) == bare
        })
        .map(|(_, &v)| v)
}

fn read_limits_in(dir: &Path) -> HashMap<String, u64> {
    fs::read_to_string(dir.join(FILE_NAME))
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

fn merge_limits_in(dir: &Path, incoming: &HashMap<String, u64>) -> anyhow::Result<()> {
    let mut current = read_limits_in(dir);
    for (k, &v) in incoming {
        if !k.trim().is_empty() && (MIN_LIMIT..=MAX_LIMIT).contains(&v) {
            current.insert(k.trim().to_string(), v);
        }
    }
    fs::create_dir_all(dir)?;
    let tmp = dir.join(format!(
        ".{FILE_NAME}.{}.{}.tmp",
        std::process::id(),
        next_seq()
    ));
    fs::write(
        &tmp,
        format!("{}\n", serde_json::to_string_pretty(&current)?),
    )?;
    fs::rename(&tmp, dir.join(FILE_NAME))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use tempfile::tempdir;

    #[test]
    fn extracts_context_limits_from_diverse_model_schemas() {
        let body = json!({
            "data": [
                { "id": "openai/gpt-4o", "context_length": 128000 },
                { "id": "local-vllm", "max_model_len": 32768 },
                { "id": "openrouter-model", "top_provider": { "context_length": 200000 } },
                { "id": "gemini-custom", "input_token_limit": 1048576 },
                { "id": "no-limit-model" }
            ]
        });
        let limits = extract_model_limits(&body);
        assert_eq!(limits.get("openai/gpt-4o"), Some(&128_000));
        assert_eq!(limits.get("local-vllm"), Some(&32_768));
        assert_eq!(limits.get("openrouter-model"), Some(&200_000));
        assert_eq!(limits.get("gemini-custom"), Some(&1_048_576));
        assert!(!limits.contains_key("no-limit-model"));
    }

    #[test]
    fn merges_and_looks_up_cached_limits() {
        let dir = tempdir().expect("tempdir");
        let mut limits = HashMap::new();
        limits.insert("anthropic/claude-sonnet-4".into(), 200_000);
        merge_limits_in(dir.path(), &limits).expect("merge");
        assert_eq!(
            lookup_in(dir.path(), "anthropic/claude-sonnet-4"),
            Some(200_000)
        );
        assert_eq!(lookup_in(dir.path(), "claude-sonnet-4"), Some(200_000));
    }

    #[test]
    fn extracts_unique_model_ids_in_order() {
        let body = json!({
            "data": [
                { "id": "glm-5.3-flash" },
                { "id": "deepseek-v4.1-flash" },
                { "id": "glm-5.3-flash" },
                { "id": "  " }
            ]
        });
        assert_eq!(
            extract_model_ids(&body),
            vec!["glm-5.3-flash", "deepseek-v4.1-flash"]
        );
    }
}
