use std::fs;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, OnceLock};

use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};
use tnexus_protocol::LlmConfig;

use crate::paths::tnexus_home;

fn settings_lock() -> &'static Mutex<()> {
    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| Mutex::new(()))
}

fn next_settings_seq() -> u64 {
    static SEQ: AtomicU64 = AtomicU64::new(0);
    SEQ.fetch_add(1, Ordering::Relaxed)
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct CustomEditor {
    pub name: String,
    pub command: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct WebSettings {
    #[serde(default = "default_language")]
    pub language: String,
    #[serde(default = "default_theme")]
    pub theme: String,
    #[serde(default = "default_accent")]
    pub accent: String,
    #[serde(default = "default_model")]
    pub model: String,
    #[serde(default = "default_models")]
    pub models: Vec<String>,
    #[serde(default)]
    pub base_url: String,
    #[serde(default)]
    pub api_key: String,
    #[serde(default)]
    pub proxy_url: String,
    #[serde(default)]
    pub fallback_model: String,
    #[serde(default = "default_editor")]
    pub external_editor: String,
    #[serde(default)]
    pub custom_editors: Vec<CustomEditor>,
    #[serde(default = "default_permission_mode")]
    pub permission_mode: String,
    #[serde(default = "default_allow_network")]
    pub allow_network: bool,
    #[serde(default = "default_auto_check_updates")]
    pub auto_check_updates: bool,
    #[serde(default = "default_update_repo")]
    pub update_repo: String,
    #[serde(default)]
    pub allow_commands: Vec<String>,
    #[serde(default)]
    pub deny_commands: Vec<String>,
    /// Model context window in tokens; drives context usage report and
    /// auto-compaction budgets. None = provider default (128k).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub context_window_tokens: Option<u64>,
    /// Max output tokens per LLM turn. None = provider default.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max_output_tokens: Option<u32>,
}

fn default_language() -> String {
    "zh-CN".into()
}

fn default_theme() -> String {
    "dark".into()
}

fn default_accent() -> String {
    "#3574f0".into()
}

fn default_model() -> String {
    "mock".into()
}

fn default_editor() -> String {
    "open".into()
}

fn default_permission_mode() -> String {
    "ask".into()
}

fn default_allow_network() -> bool {
    true
}

fn default_auto_check_updates() -> bool {
    true
}

fn default_update_repo() -> String {
    "1607lucky/T-Nexus-IDE".into()
}

fn default_models() -> Vec<String> {
    vec![
        "gpt-4o".into(),
        "deepseek-chat".into(),
        "deepseek-reasoner".into(),
        "mock".into(),
    ]
}

impl Default for WebSettings {
    fn default() -> Self {
        Self {
            language: default_language(),
            theme: default_theme(),
            accent: default_accent(),
            model: default_model(),
            models: default_models(),
            base_url: String::new(),
            api_key: String::new(),
            proxy_url: String::new(),
            fallback_model: String::new(),
            external_editor: default_editor(),
            custom_editors: Vec::new(),
            permission_mode: default_permission_mode(),
            allow_network: default_allow_network(),
            auto_check_updates: default_auto_check_updates(),
            update_repo: default_update_repo(),
            allow_commands: Vec::new(),
            deny_commands: Vec::new(),
            context_window_tokens: None,
            max_output_tokens: None,
        }
    }
}

pub fn load_settings() -> WebSettings {
    let path = tnexus_home().join("web-settings.json");
    let mut settings: WebSettings = fs::read_to_string(&path)
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default();
    if settings.api_key.is_empty() {
        if let Ok(key) =
            std::env::var("TNEXUS_API_KEY").or_else(|_| std::env::var("OPENAI_API_KEY"))
        {
            settings.api_key = key;
        }
    }
    if settings.base_url.is_empty() {
        if let Ok(url) = std::env::var("TNEXUS_BASE_URL") {
            settings.base_url = url;
        }
    }
    settings
}

pub fn save_settings(mut next: WebSettings) -> Result<WebSettings> {
    next.permission_mode = match next.permission_mode.as_str() {
        "auto" => "auto".into(),
        "always" => "always".into(),
        _ => "ask".into(),
    };
    next.allow_commands = next
        .allow_commands
        .into_iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();
    next.deny_commands = next
        .deny_commands
        .into_iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();
    next.language = if next.language == "en" {
        "en".into()
    } else {
        "zh-CN".into()
    };
    next.theme = match next.theme.as_str() {
        "light" => "light".into(),
        "system" => "system".into(),
        _ => "dark".into(),
    };
    next.accent = normalize_accent(&next.accent);
    next.model = next.model.trim().to_string();
    if next.model.is_empty() {
        next.model = default_model();
    }
    next.models = next
        .models
        .into_iter()
        .map(|m| m.trim().to_string())
        .filter(|m| !m.is_empty())
        .collect();
    if !next.models.iter().any(|item| item == &next.model) {
        next.models.insert(0, next.model.clone());
    }
    next.base_url = next.base_url.trim().to_string();
    next.api_key = next.api_key.trim().to_string();
    next.proxy_url = next.proxy_url.trim().to_string();
    next.fallback_model = next.fallback_model.trim().to_string();
    next.update_repo = next.update_repo.trim().trim_matches('/').to_string();
    if next.update_repo.is_empty() {
        next.update_repo = default_update_repo();
    }
    next.external_editor = if next.external_editor.trim().is_empty() {
        default_editor()
    } else {
        next.external_editor.trim().to_string()
    };
    write_settings(&next)?;
    Ok(next)
}

pub fn save_model(model: &str) -> Result<()> {
    let mut settings = load_settings();
    settings.model = model.to_string();
    if !settings.models.iter().any(|item| item == model) {
        settings.models.insert(0, model.to_string());
    }
    write_settings(&settings)
}

pub fn add_allow_command(raw: &str) -> Result<()> {
    let rule = normalize_allow_rule(raw);
    if rule.is_empty() {
        return Ok(());
    }
    let mut settings = load_settings();
    if !settings.allow_commands.iter().any(|item| item == &rule) {
        settings.allow_commands.push(rule);
        write_settings(&settings)?;
    }
    Ok(())
}

fn normalize_accent(raw: &str) -> String {
    let trimmed = raw.trim().to_ascii_lowercase();
    let valid = trimmed.len() == 7
        && trimmed.starts_with('#')
        && trimmed[1..].chars().all(|c| c.is_ascii_hexdigit());
    if valid {
        trimmed
    } else {
        default_accent()
    }
}

fn normalize_allow_rule(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    if trimmed.starts_with("mcp:") || trimmed.starts_with("write:") {
        return trimmed.to_string();
    }
    let parts: Vec<&str> = trimmed.split_whitespace().collect();
    if parts.len() >= 2 {
        format!("{} {}", parts[0], parts[1])
    } else {
        trimmed.to_string()
    }
}

pub fn save_permission_mode(mode: &str) -> Result<WebSettings> {
    let mut settings = load_settings();
    settings.permission_mode = match mode {
        "auto" => "auto".into(),
        "always" => "always".into(),
        _ => "ask".into(),
    };
    write_settings(&settings)?;
    Ok(settings)
}

pub fn save_context_window(tokens: Option<u64>) -> Result<()> {
    let mut settings = load_settings();
    settings.context_window_tokens = tokens.filter(|&v| v >= 1_000);
    write_settings(&settings)
}

pub fn llm_config(settings: &WebSettings) -> LlmConfig {
    LlmConfig {
        base_url: settings.base_url.clone(),
        api_key: settings.api_key.clone(),
        model: settings.model.clone(),
        proxy_url: non_empty(&settings.proxy_url),
        extra_headers: None,
        fallback_model: non_empty(&settings.fallback_model),
        embedding_model: None,
        temperature: None,
        max_tokens: settings.max_output_tokens,
        max_mode: None,
        reasoning_effort: None,
        context_window_tokens: Some(crate::model_meta::effective_context_window(settings).tokens),
    }
}

fn non_empty(value: &str) -> Option<String> {
    let trimmed = value.trim();
    if trimmed.is_empty() {
        None
    } else {
        Some(trimmed.to_string())
    }
}

fn write_settings(settings: &WebSettings) -> Result<()> {
    let _guard = settings_lock().lock();
    let dir = tnexus_home();
    fs::create_dir_all(&dir)?;
    let tmp = dir.join(format!(
        ".web-settings.json.{}.{}.tmp",
        std::process::id(),
        next_settings_seq()
    ));
    fs::write(
        &tmp,
        format!("{}\n", serde_json::to_string_pretty(settings)?),
    )
    .context("write web-settings.json")?;
    fs::rename(&tmp, dir.join("web-settings.json")).context("replace web-settings.json")
}
