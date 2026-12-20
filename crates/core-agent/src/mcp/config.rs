use std::collections::HashMap;
use std::fs;
use std::path::Path;

use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};

pub const MCP_CONFIG_REL_PATH: &str = ".t-nexus/mcp.json";

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
pub struct McpConfig {
    #[serde(rename = "mcpServers", default)]
    pub mcp_servers: HashMap<String, McpServerConfig>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct McpServerConfig {
    #[serde(default)]
    pub command: String,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub env: HashMap<String, String>,
    #[serde(default)]
    pub url: Option<String>,
    #[serde(default)]
    pub headers: HashMap<String, String>,
    #[serde(default)]
    pub disabled: bool,
    #[serde(default, rename = "disabledTools")]
    pub disabled_tools: Vec<String>,
}

/// Loads global `~/.t-nexus/mcp.json` and merges optional `<workspace>/.t-nexus/mcp.json`.
pub fn load_mcp_config(workspace_root: &Path) -> Result<Option<McpConfig>> {
    let mut merged = McpConfig::default();
    let mut found = false;

    if let Ok(home) = std::env::var("HOME").or_else(|_| std::env::var("USERPROFILE")) {
        let global_path = std::path::PathBuf::from(home).join(MCP_CONFIG_REL_PATH);
        if global_path.exists() {
            if let Ok(cfg) = parse_mcp_file(&global_path) {
                merged.mcp_servers.extend(cfg.mcp_servers);
                found = true;
            }
        }
    }

    let local_path = workspace_root.join(MCP_CONFIG_REL_PATH);
    if local_path.exists() {
        let cfg = parse_mcp_file(&local_path)?;
        merged.mcp_servers.extend(cfg.mcp_servers);
        found = true;
    }

    let cursor_path = workspace_root.join(".cursor/mcp.json");
    if cursor_path.exists() {
        let cfg = parse_mcp_file(&cursor_path)?;
        merged.mcp_servers.extend(cfg.mcp_servers);
        found = true;
    }

    Ok(if found { Some(merged) } else { None })
}

fn parse_mcp_file(path: &Path) -> Result<McpConfig> {
    let raw = fs::read_to_string(path)
        .with_context(|| format!("Failed to read MCP config at {}", path.display()))?;
    serde_json::from_str(&raw)
        .with_context(|| format!("Failed to parse MCP config JSON at {}", path.display()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    static HOME_LOCK: Mutex<()> = Mutex::new(());

    #[test]
    fn returns_none_when_mcp_config_missing() {
        let _guard = HOME_LOCK.lock().expect("home lock");
        let dir = std::env::temp_dir().join("tnexus-mcp-missing-test");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("create temp dir");
        let previous = std::env::var("HOME").ok();
        std::env::set_var("HOME", &dir);

        let loaded = load_mcp_config(&dir).expect("load should succeed");
        if let Some(home) = previous {
            std::env::set_var("HOME", home);
        }
        assert!(loaded.is_none());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn parses_valid_mcp_config_json() {
        let _guard = HOME_LOCK.lock().expect("home lock");
        let dir = std::env::temp_dir().join("tnexus-mcp-valid-test");
        let _ = fs::remove_dir_all(&dir);
        let cfg_dir = dir.join(".t-nexus");
        fs::create_dir_all(&cfg_dir).expect("create .t-nexus dir");
        fs::write(
            cfg_dir.join("mcp.json"),
            r#"{"mcpServers":{"demo":{"command":"node","args":["-v"],"env":{"FOO":"bar"}}}}"#,
        )
        .expect("write mcp.json");

        let loaded = load_mcp_config(&dir)
            .expect("load should succeed")
            .expect("config should exist");
        let demo = loaded.mcp_servers.get("demo").expect("demo server");
        assert_eq!(demo.command, "node");
        assert_eq!(demo.args, vec!["-v"]);
        assert_eq!(demo.env.get("FOO").map(String::as_str), Some("bar"));
        assert!(!demo.disabled);

        let _ = fs::remove_dir_all(&dir);
    }
}
