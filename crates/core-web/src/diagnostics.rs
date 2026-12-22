use std::fs;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

use anyhow::Context;
use axum::extract::State;
use axum::Json;
use serde::Deserialize;
use serde_json::{json, Value};

use crate::http::{App, AppError};
use crate::paths::{home_dir, tnexus_home};
use crate::settings;
use crate::workspace::WorkspaceState;

const MAX_BUNDLE_BYTES: usize = 950_000;
const MAX_LOG_LINES: usize = 250;
const MAX_STRING_CHARS: usize = 2_400;

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportDiagnosticsBody {
    pub report_id: String,
    #[serde(default)]
    pub category: String,
    #[serde(default)]
    pub user_note: String,
    #[serde(default)]
    pub anchor_session_id: Option<String>,
    #[serde(default)]
    pub anchor_message_id: Option<String>,
    #[serde(default)]
    pub error_summary: Option<String>,
    #[serde(default = "default_true")]
    pub include_timeline: bool,
    #[serde(default = "default_true")]
    pub include_logs: bool,
    #[serde(default)]
    pub browser: Option<String>,
    #[serde(default)]
    pub index_status: Option<String>,
    #[serde(default)]
    pub mode: Option<String>,
    #[serde(default)]
    pub timeline: Option<Vec<Value>>,
    #[serde(default)]
    pub frontend_errors: Vec<Value>,
}

fn default_true() -> bool {
    true
}

pub async fn post_export(
    State(app): State<App>,
    Json(body): Json<ExportDiagnosticsBody>,
) -> Result<Json<Value>, AppError> {
    let ws = app.host.workspace.lock().await.clone();
    let res = tokio::task::spawn_blocking(move || build_response(body, &ws))
        .await
        .context("diagnostics export task join")?;
    Ok(Json(res))
}

struct Redactor {
    home: String,
    roots: Vec<String>,
    api_key: String,
}

impl Redactor {
    fn new(ws: &WorkspaceState, api_key: String) -> Self {
        let mut roots = ws.roots.clone();
        if let Some(p) = &ws.primary {
            if !roots.contains(p) {
                roots.push(p.clone());
            }
        }
        if let Some(wf) = &ws.workspace_file {
            if !roots.contains(wf) {
                roots.push(wf.clone());
            }
        }
        roots.sort_by_key(|r| std::cmp::Reverse(r.len()));
        Self {
            home: home_dir().display().to_string(),
            roots,
            api_key: api_key.trim().to_string(),
        }
    }

    fn redact_str(&self, raw: &str) -> String {
        let mut s = truncate_chars(raw, MAX_STRING_CHARS);
        if !self.api_key.is_empty() && self.api_key.len() >= 6 {
            s = s.replace(&self.api_key, "<REDACTED_API_KEY>");
        }
        for root in &self.roots {
            if !root.is_empty() {
                s = s.replace(root, "<WORKSPACE>");
            }
        }
        if !self.home.is_empty() && self.home != "/" {
            s = s.replace(&self.home, "<HOME>");
        }
        redact_inline_secrets(&s)
    }

    fn redact_value(&self, val: Value) -> Value {
        match val {
            Value::String(s) => Value::String(self.redact_str(&s)),
            Value::Array(items) => {
                Value::Array(items.into_iter().map(|v| self.redact_value(v)).collect())
            }
            Value::Object(map) => Value::Object(
                map.into_iter()
                    .map(|(k, v)| (k, self.redact_value(v)))
                    .collect(),
            ),
            other => other,
        }
    }
}

fn build_response(body: ExportDiagnosticsBody, ws: &WorkspaceState) -> Value {
    let cfg = settings::load_settings();
    let redactor = Redactor::new(ws, cfg.api_key.clone());
    let report_id = sanitize_id(&body.report_id);
    let now_secs = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);

    let ws_kind = if ws.workspace_file.is_some() || ws.roots.len() > 1 {
        "workspace"
    } else if ws.primary.is_some() {
        "project"
    } else {
        "unbound"
    };

    let logs = if body.include_logs {
        let mut raw_logs = tail_log_lines(&tnexus_home().join("web.log"), MAX_LOG_LINES);
        if raw_logs.is_empty() {
            raw_logs = crate::log_buffer::recent_lines(MAX_LOG_LINES);
        }
        raw_logs
            .into_iter()
            .map(|l| Value::String(redactor.redact_str(&l)))
            .collect::<Vec<_>>()
    } else {
        Vec::new()
    };

    let timeline = if body.include_timeline {
        body.timeline
            .unwrap_or_default()
            .into_iter()
            .map(|v| redactor.redact_value(v))
            .collect::<Vec<_>>()
    } else {
        Vec::new()
    };

    let frontend_errors = body
        .frontend_errors
        .into_iter()
        .take(25)
        .map(|v| redactor.redact_value(v))
        .collect::<Vec<_>>();

    let mut bundle = json!({
        "schemaVersion": 1,
        "reportId": report_id,
        "createdAtUnix": now_secs,
        "summary": {
            "category": body.category,
            "userNote": redactor.redact_str(&body.user_note),
            "anchorSessionId": body.anchor_session_id,
            "anchorMessageId": body.anchor_message_id,
            "error": body.error_summary.as_deref().map(|e| redactor.redact_str(e)),
        },
        "environment": {
            "appVersion": env!("CARGO_PKG_VERSION"),
            "platform": format!("{}-{}", std::env::consts::OS, std::env::consts::ARCH),
            "browser": body.browser,
            "model": cfg.model,
            "mode": body.mode,
            "permissionMode": cfg.permission_mode,
            "workspaceKind": ws_kind,
            "rootCount": ws.roots.len(),
            "indexStatus": body.index_status.as_deref().map(|s| redactor.redact_str(s)),
        },
        "timeline": timeline,
        "frontendErrors": frontend_errors,
        "daemonLogs": logs,
    });

    let serialized = enforce_size_limit(&mut bundle);
    let filename = format!("tnexus-diag-{report_id}.json");
    json!({
        "filename": filename,
        "sizeBytes": serialized.len(),
        "repo": cfg.update_repo,
        "appVersion": env!("CARGO_PKG_VERSION"),
        "content": serialized,
    })
}

fn enforce_size_limit(bundle: &mut Value) -> String {
    let mut text = serde_json::to_string_pretty(bundle).unwrap_or_else(|_| "{}".to_string());
    if text.len() <= MAX_BUNDLE_BYTES {
        return text;
    }
    if let Some(logs) = bundle.get_mut("daemonLogs").and_then(Value::as_array_mut) {
        if logs.len() > 80 {
            let drain_end = logs.len() - 80;
            logs.drain(0..drain_end);
        }
    }
    text = serde_json::to_string_pretty(bundle).unwrap_or_else(|_| "{}".to_string());
    if text.len() <= MAX_BUNDLE_BYTES {
        return text;
    }
    loop {
        let len = bundle
            .get("timeline")
            .and_then(Value::as_array)
            .map(Vec::len)
            .unwrap_or(0);
        if len <= 4 {
            break;
        }
        if let Some(tl) = bundle.get_mut("timeline").and_then(Value::as_array_mut) {
            tl.remove(0);
        }
        let compact = serde_json::to_string(bundle).unwrap_or_else(|_| "{}".to_string());
        if compact.len() <= MAX_BUNDLE_BYTES {
            return compact;
        }
    }
    let compact = serde_json::to_string(bundle).unwrap_or_else(|_| "{}".to_string());
    if compact.len() <= MAX_BUNDLE_BYTES {
        return compact;
    }
    if let Some(logs) = bundle.get_mut("daemonLogs").and_then(Value::as_array_mut) {
        logs.clear();
    }
    serde_json::to_string(bundle).unwrap_or_else(|_| "{}".to_string())
}

fn tail_log_lines(path: &Path, max_lines: usize) -> Vec<String> {
    let Ok(raw) = fs::read_to_string(path) else {
        return Vec::new();
    };
    let lines: Vec<&str> = raw.lines().collect();
    let start = lines.len().saturating_sub(max_lines);
    lines[start..].iter().map(|s| (*s).to_string()).collect()
}

fn sanitize_id(raw: &str) -> String {
    let clean: String = raw
        .chars()
        .filter(|c| c.is_ascii_alphanumeric() || *c == '_' || *c == '-')
        .take(36)
        .collect();
    if clean.is_empty() {
        "fbk_report".to_string()
    } else {
        clean
    }
}

fn truncate_chars(s: &str, max: usize) -> String {
    if s.chars().count() <= max {
        return s.to_string();
    }
    let head: String = s.chars().take(max).collect();
    format!("{head}…(truncated)")
}

fn redact_inline_secrets(input: &str) -> String {
    let prefixes = ["sk-", "ghp_", "gho_", "AIza", "xoxb-", "Bearer "];
    let mut out = input.to_string();
    for prefix in prefixes {
        let mut cursor = 0;
        while let Some(rel) = out[cursor..].find(prefix) {
            let start = cursor + rel;
            let token_start = start + prefix.len();
            let token_len = out[token_start..]
                .chars()
                .take_while(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
                .map(char::len_utf8)
                .sum::<usize>();
            if token_len >= 12 {
                let replacement = if prefix == "Bearer " {
                    "Bearer <REDACTED>"
                } else {
                    "<REDACTED_SECRET>"
                };
                out.replace_range(start..token_start + token_len, replacement);
                cursor = start + replacement.len();
            } else {
                cursor = token_start;
            }
        }
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn redacts_keys_secrets_and_paths() {
        let ws = WorkspaceState {
            roots: vec!["/tmp/my-secret-proj".to_string()],
            primary: Some("/tmp/my-secret-proj".to_string()),
            workspace_file: None,
            open_file: None,
        };
        let redactor = Redactor::new(&ws, "my-custom-secret-key-999".to_string());
        let out = redactor.redact_str(
            "failed at /tmp/my-secret-proj/src/lib.rs with Bearer abcdef1234567890 and sk-1234567890abcdef and my-custom-secret-key-999",
        );
        assert!(!out.contains("my-secret-proj"));
        assert!(!out.contains("abcdef1234567890"));
        assert!(!out.contains("sk-1234567890abcdef"));
        assert!(!out.contains("my-custom-secret-key-999"));
        assert!(out.contains("<WORKSPACE>"));
        assert!(out.contains("Bearer <REDACTED>"));
        assert!(out.contains("<REDACTED_SECRET>"));
        assert!(out.contains("<REDACTED_API_KEY>"));
    }

    #[test]
    fn enforces_under_one_megabyte_limit() {
        let big = "x".repeat(40_000);
        let mut bundle = json!({
            "schemaVersion": 1,
            "timeline": (0..40).map(|i| json!({ "id": i, "content": big })).collect::<Vec<_>>(),
            "daemonLogs": (0..200).map(|i| format!("log line {i} {}", "y".repeat(2000))).collect::<Vec<_>>(),
        });
        let out = enforce_size_limit(&mut bundle);
        assert!(out.len() <= MAX_BUNDLE_BYTES);
    }
}
