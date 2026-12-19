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
    pub command: String,
    #[serde(default)]
    pub args: Vec<String>,
    #[serde(default)]
    pub env: HashMap<String, String>,
    #[serde(default)]
    pub disabled: bool,
}

/// Loads `<workspace>/.t-nexus/mcp.json` if it exists.
pub fn load_mcp_config(workspace_root: &Path) -> Result<Option<McpConfig>> {
    let path = workspace_root.join(MCP_CONFIG_REL_PATH);
    if !path.exists() {
        return Ok(None);
    }

    let raw = fs::read_to_string(&path)
        .with_context(|| format!("Failed to read MCP config at {}", path.display()))?;
    let parsed: McpConfig = serde_json::from_str(&raw)
        .with_context(|| format!("Failed to parse MCP config JSON at {}", path.display()))?;
    Ok(Some(parsed))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn returns_none_when_mcp_config_missing() {
        let dir = std::env::temp_dir().join("tnexus-mcp-missing-test");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("create temp dir");

        let loaded = load_mcp_config(&dir).expect("load should succeed");
        assert!(loaded.is_none());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn parses_valid_mcp_config_json() {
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
