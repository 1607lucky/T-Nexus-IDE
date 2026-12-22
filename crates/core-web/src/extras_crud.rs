use std::fs;
use std::path::Path;

use anyhow::{bail, Context, Result};
use serde::Deserialize;
use serde_json::{json, Value};

use crate::extras::{list_mcp_servers, list_rules, McpServerItem, RuleItem};
use crate::paths::tnexus_home;

#[derive(Debug, Deserialize)]
pub struct SaveRuleBody {
    pub name: String,
    pub content: String,
}

#[derive(Debug, Deserialize)]
pub struct SaveMcpBody {
    pub name: String,
    #[serde(default)]
    pub command: String,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub url: String,
}

pub fn read_rule(name: &str) -> Result<String> {
    validate_rule_name(name)?;
    let path = tnexus_home().join("rules").join(name);
    fs::read_to_string(&path).with_context(|| format!("读取规则失败: {name}"))
}

pub fn save_rule(name: &str, content: &str) -> Result<Vec<RuleItem>> {
    let normalized = normalize_rule_name(name)?;
    let dir = tnexus_home().join("rules");
    fs::create_dir_all(&dir).context("创建 rules 目录失败")?;
    fs::write(dir.join(&normalized), content).context("保存规则失败")?;
    Ok(list_rules())
}

pub fn delete_rule(name: &str) -> Result<Vec<RuleItem>> {
    validate_rule_name(name)?;
    let path = tnexus_home().join("rules").join(name);
    if path.is_file() {
        fs::remove_file(&path).context("删除规则失败")?;
    }
    Ok(list_rules())
}

pub fn save_mcp_server(body: SaveMcpBody) -> Result<Vec<McpServerItem>> {
    let name = body.name.trim();
    if name.is_empty() || name.contains('/') || name.contains('\\') {
        bail!("MCP 服务器名称不合法");
    }
    let home = tnexus_home();
    let mut parsed = read_mcp_json(&home);
    let map = parsed
        .as_object_mut()
        .and_then(|o| o.get_mut("mcpServers"))
        .and_then(Value::as_object_mut)
        .context("mcp.json 格式无效")?;
    let mut obj = map
        .get(name)
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default();
    if !body.url.trim().is_empty() {
        obj.insert("url".into(), json!(body.url.trim()));
        obj.remove("command");
        obj.remove("args");
    } else if !body.command.trim().is_empty() {
        obj.insert("command".into(), json!(body.command.trim()));
        obj.insert("args".into(), json!(body.args));
        obj.remove("url");
    } else {
        bail!("请填写启动命令（command）或 HTTP 地址（url）");
    }
    obj.entry("disabled").or_insert(Value::Bool(false));
    map.insert(name.to_string(), Value::Object(obj));
    write_mcp_json(&home, &parsed)?;
    Ok(list_mcp_servers())
}

pub fn delete_mcp_server(name: &str) -> Result<Vec<McpServerItem>> {
    let home = tnexus_home();
    let mut parsed = read_mcp_json(&home);
    if let Some(map) = parsed.get_mut("mcpServers").and_then(Value::as_object_mut) {
        map.remove(name.trim());
    }
    write_mcp_json(&home, &parsed)?;
    Ok(list_mcp_servers())
}

fn normalize_rule_name(raw: &str) -> Result<String> {
    let trimmed = raw.trim();
    let name = if trimmed.ends_with(".md") || trimmed.ends_with(".mdc") || trimmed.ends_with(".txt")
    {
        trimmed.to_string()
    } else {
        format!("{trimmed}.md")
    };
    validate_rule_name(&name)?;
    Ok(name)
}

fn validate_rule_name(name: &str) -> Result<()> {
    if name.is_empty()
        || matches!(name, ".md" | ".mdc" | ".txt")
        || name.contains('/')
        || name.contains('\\')
        || name.contains("..")
    {
        bail!("规则文件名不合法");
    }
    Ok(())
}

fn read_mcp_json(home: &Path) -> Value {
    fs::read_to_string(home.join("mcp.json"))
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .filter(|v: &Value| v.get("mcpServers").and_then(Value::as_object).is_some())
        .unwrap_or_else(|| json!({ "mcpServers": {} }))
}

fn write_mcp_json(home: &Path, value: &Value) -> Result<()> {
    fs::create_dir_all(home)?;
    let dest = home.join("mcp.json");
    let tmp = home.join(format!(".mcp.{}.tmp", std::process::id()));
    fs::write(&tmp, format!("{}\n", serde_json::to_string_pretty(value)?))
        .context("写入 mcp.json 临时文件失败")?;
    fs::rename(&tmp, &dest).context("替换 mcp.json 失败")
}
