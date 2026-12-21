use std::fs;
use std::path::Path;
use std::process::Command;
use std::time::{Duration, Instant};

use anyhow::{bail, Context, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::paths::{reject_dotdot, tnexus_home};
use crate::settings::load_settings;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct RuleItem {
    pub name: String,
    pub enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct McpServerItem {
    pub name: String,
    pub enabled: bool,
    pub command: String,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub url: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct ConnectionTestResult {
    pub ok: bool,
    #[serde(rename = "latencyMs")]
    pub latency_ms: u64,
    pub message: String,
}

#[derive(Debug, Deserialize)]
pub struct TestConnectionBody {
    pub base_url: String,
    pub api_key: String,
    pub model: String,
    #[serde(default)]
    pub proxy_url: String,
}

pub fn list_rules() -> Vec<RuleItem> {
    list_rules_in(&tnexus_home())
}

pub fn toggle_rule(name: &str, enabled: bool) -> Result<Vec<RuleItem>> {
    toggle_rule_in(&tnexus_home(), name, enabled)
}

pub fn list_mcp_servers() -> Vec<McpServerItem> {
    list_mcp_in(&tnexus_home())
}

pub fn toggle_mcp_server(name: &str, enabled: bool) -> Result<Vec<McpServerItem>> {
    toggle_mcp_in(&tnexus_home(), name, enabled)
}

pub fn open_in_external_editor(path: &str, line: Option<u64>) -> Result<()> {
    reject_dotdot(path)?;
    let editor = load_settings().external_editor;
    let target = match line {
        Some(n) if editor == "cursor" || editor == "code" => format!("{path}:{n}"),
        _ => path.to_string(),
    };
    let mut cmd = Command::new(&editor);
    if editor == "cursor" || editor == "code" {
        cmd.arg("-g");
    }
    cmd.arg(&target)
        .spawn()
        .with_context(|| format!("launch external editor `{editor}`"))?;
    Ok(())
}

pub async fn test_llm_connection(body: TestConnectionBody) -> ConnectionTestResult {
    let base = body.base_url.trim().trim_end_matches('/');
    if base.is_empty() && body.model.trim() == "mock" {
        return ConnectionTestResult {
            ok: true,
            latency_ms: 0,
            message: "Mock 模式就绪（无需 API Key）".into(),
        };
    }
    if base.is_empty() {
        return ConnectionTestResult {
            ok: false,
            latency_ms: 0,
            message: "请先填写 API Base URL".into(),
        };
    }
    let mut builder = reqwest::Client::builder().timeout(Duration::from_secs(10));
    if !body.proxy_url.trim().is_empty() {
        match reqwest::Proxy::all(body.proxy_url.trim()) {
            Ok(proxy) => builder = builder.proxy(proxy),
            Err(err) => {
                return ConnectionTestResult {
                    ok: false,
                    latency_ms: 0,
                    message: format!("代理地址无效: {err}"),
                };
            }
        }
    }
    let client = match builder.build() {
        Ok(c) => c,
        Err(err) => {
            return ConnectionTestResult {
                ok: false,
                latency_ms: 0,
                message: format!("初始化 HTTP 客户端失败: {err}"),
            };
        }
    };
    let url = if base.ends_with("/models") {
        base.to_string()
    } else {
        format!("{base}/models")
    };
    let start = Instant::now();
    let mut req = client.get(&url);
    if !body.api_key.trim().is_empty() {
        req = req
            .bearer_auth(body.api_key.trim())
            .header("x-api-key", body.api_key.trim());
    }
    match req.send().await {
        Ok(resp) => {
            let latency_ms = start.elapsed().as_millis() as u64;
            let status = resp.status();
            if status.is_success() {
                ConnectionTestResult {
                    ok: true,
                    latency_ms,
                    message: format!("连接成功（HTTP {}，{latency_ms}ms）", status.as_u16()),
                }
            } else {
                ConnectionTestResult {
                    ok: false,
                    latency_ms,
                    message: format!(
                        "接口返回 HTTP {}，请检查 Base URL 或 API Key",
                        status.as_u16()
                    ),
                }
            }
        }
        Err(err) => ConnectionTestResult {
            ok: false,
            latency_ms: start.elapsed().as_millis() as u64,
            message: format!("连接失败: {err}"),
        },
    }
}

fn list_rules_in(home: &Path) -> Vec<RuleItem> {
    let dir = home.join("rules");
    let Ok(entries) = fs::read_dir(&dir) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().to_string();
        if !(name.ends_with(".md") || name.ends_with(".mdc") || name.ends_with(".txt")) {
            continue;
        }
        let body = fs::read_to_string(entry.path()).unwrap_or_default();
        let enabled = !body.to_lowercase().contains("enabled: false");
        out.push(RuleItem { name, enabled });
    }
    out.sort_by(|a, b| a.name.cmp(&b.name));
    out
}

fn toggle_rule_in(home: &Path, name: &str, enabled: bool) -> Result<Vec<RuleItem>> {
    if name.is_empty() || name.contains('/') || name.contains('\\') || name.contains("..") {
        bail!("invalid rule name");
    }
    let path = home.join("rules").join(name);
    if !path.is_file() {
        bail!("rule not found: {name}");
    }
    let body = fs::read_to_string(&path).context("read rule")?;
    let next = update_rule_frontmatter(&body, enabled);
    fs::write(&path, next).context("write rule")?;
    Ok(list_rules_in(home))
}

fn update_rule_frontmatter(body: &str, enabled: bool) -> String {
    let flag = if enabled { "true" } else { "false" };
    let mut lines: Vec<String> = body.lines().map(ToOwned::to_owned).collect();
    if let Some(pos) = lines
        .iter()
        .position(|line| line.trim().to_lowercase().starts_with("enabled:"))
    {
        lines[pos] = format!("enabled: {flag}");
        return format!("{}\n", lines.join("\n"));
    }
    if body.trim_start().starts_with("---") {
        return body.replacen("---", &format!("---\nenabled: {flag}"), 1);
    }
    format!("---\nenabled: {flag}\n---\n\n{body}")
}

fn list_mcp_in(home: &Path) -> Vec<McpServerItem> {
    let parsed = read_mcp_json(home);
    let Some(map) = parsed.get("mcpServers").and_then(Value::as_object) else {
        return Vec::new();
    };
    let mut out = Vec::new();
    for (name, cfg) in map {
        let enabled = !cfg
            .get("disabled")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        let url = cfg
            .get("url")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        let command = cfg
            .get("command")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string();
        let args = cfg
            .get("args")
            .and_then(Value::as_array)
            .map(|list| {
                list.iter()
                    .filter_map(Value::as_str)
                    .map(str::to_string)
                    .collect()
            })
            .unwrap_or_default();
        out.push(McpServerItem {
            name: name.clone(),
            enabled,
            command,
            args,
            url,
        });
    }
    out.sort_by(|a, b| a.name.cmp(&b.name));
    out
}

fn toggle_mcp_in(home: &Path, name: &str, enabled: bool) -> Result<Vec<McpServerItem>> {
    let mut parsed = read_mcp_json(home);
    let Some(server) = parsed
        .get_mut("mcpServers")
        .and_then(Value::as_object_mut)
        .and_then(|m| m.get_mut(name))
        .and_then(Value::as_object_mut)
    else {
        bail!("MCP server not found: {name}");
    };
    server.insert("disabled".into(), Value::Bool(!enabled));
    fs::create_dir_all(home)?;
    fs::write(
        home.join("mcp.json"),
        format!("{}\n", serde_json::to_string_pretty(&parsed)?),
    )
    .context("write mcp.json")?;
    Ok(list_mcp_in(home))
}

fn read_mcp_json(home: &Path) -> Value {
    fs::read_to_string(home.join("mcp.json"))
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_else(|| json!({ "mcpServers": {} }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn toggle_rule_updates_enabled_flag() {
        let dir = tempdir().expect("tempdir");
        fs::create_dir_all(dir.path().join("rules")).expect("mkdir");
        fs::write(dir.path().join("rules/style.md"), "# Rule\n").expect("write");

        let list1 = toggle_rule_in(dir.path(), "style.md", false).expect("disable");
        assert_eq!(list1.len(), 1);
        assert!(!list1[0].enabled);

        let list2 = toggle_rule_in(dir.path(), "style.md", true).expect("enable");
        assert!(list2[0].enabled);
    }

    #[test]
    fn toggle_mcp_updates_disabled_flag() {
        let dir = tempdir().expect("tempdir");
        fs::write(
            dir.path().join("mcp.json"),
            r#"{"mcpServers":{"demo":{"command":"npx"}}}"#,
        )
        .expect("write");

        let list1 = toggle_mcp_in(dir.path(), "demo", false).expect("disable");
        assert_eq!(list1.len(), 1);
        assert!(!list1[0].enabled);

        let list2 = toggle_mcp_in(dir.path(), "demo", true).expect("enable");
        assert!(list2[0].enabled);
    }
}
