use std::path::Path;
use std::time::Duration;

use tnexus_protocol::McpServerStatus;
use tokio_util::sync::CancellationToken;

use crate::mcp::client::McpClient;
use crate::mcp::config::{load_mcp_config, McpServerConfig};
use crate::mcp::http_client::HttpMcpClient;

const PROBE_TIMEOUT: Duration = Duration::from_secs(6);

/// Probes all configured MCP servers (global `~/.t-nexus/mcp.json` or workspace override)
/// and reports live connectivity and discovered tool counts.
pub async fn probe_workspace_mcp(workspace_root: &Path) -> Vec<McpServerStatus> {
    let cfg = match load_mcp_config(workspace_root) {
        Ok(Some(c)) => c,
        Ok(None) => return Vec::new(),
        Err(err) => {
            return vec![McpServerStatus {
                name: "mcp.json".to_string(),
                transport: "config".to_string(),
                disabled: false,
                connected: false,
                tool_count: 0,
                tools: Vec::new(),
                error: Some(format!("Invalid MCP config: {err:#}")),
            }];
        }
    };

    let mut names: Vec<String> = cfg.mcp_servers.keys().cloned().collect();
    names.sort();

    let mut set = tokio::task::JoinSet::new();
    for name in names {
        let Some(server_cfg) = cfg.mcp_servers.get(&name).cloned() else {
            continue;
        };
        let root = workspace_root.to_path_buf();
        set.spawn(async move { probe_single_server(&root, &name, &server_cfg).await });
    }

    let mut results = Vec::new();
    while let Some(joined) = set.join_next().await {
        if let Ok(status) = joined {
            results.push(status);
        }
    }
    results.sort_by(|a, b| a.name.cmp(&b.name));
    results
}

async fn probe_single_server(
    workspace_root: &Path,
    name: &str,
    server_cfg: &McpServerConfig,
) -> McpServerStatus {
    let url = server_cfg
        .url
        .as_deref()
        .map(str::trim)
        .filter(|u| !u.is_empty());
    let transport = if url.is_some() { "http" } else { "stdio" }.to_string();

    if server_cfg.disabled {
        return McpServerStatus {
            name: name.to_string(),
            transport,
            disabled: true,
            connected: false,
            tool_count: 0,
            tools: Vec::new(),
            error: None,
        };
    }

    let cancel = CancellationToken::new();
    let probe = async {
        if let Some(endpoint) = url {
            let mut client =
                HttpMcpClient::connect(endpoint, server_cfg.headers.clone(), &cancel).await?;
            client.list_tools(&cancel).await
        } else {
            let mut client = McpClient::connect(workspace_root, server_cfg, &cancel).await?;
            client.list_tools(&cancel).await
        }
    };

    match tokio::time::timeout(PROBE_TIMEOUT, probe).await {
        Ok(Ok(tools)) => {
            let tool_names: Vec<String> = tools.into_iter().map(|t| t.name).collect();
            McpServerStatus {
                name: name.to_string(),
                transport,
                disabled: false,
                connected: true,
                tool_count: tool_names.len(),
                tools: tool_names,
                error: None,
            }
        }
        Ok(Err(err)) => McpServerStatus {
            name: name.to_string(),
            transport,
            disabled: false,
            connected: false,
            tool_count: 0,
            tools: Vec::new(),
            error: Some(format!("{err:#}")),
        },
        Err(_) => McpServerStatus {
            name: name.to_string(),
            transport,
            disabled: false,
            connected: false,
            tool_count: 0,
            tools: Vec::new(),
            error: Some("Timed out after 6s".to_string()),
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[tokio::test]
    async fn probes_stdio_disabled_and_offline_servers_concurrently() {
        let dir = std::env::temp_dir().join(format!("tnexus-mcp-status-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(dir.join(".t-nexus")).expect("create .t-nexus");

        let mock_server_js = r#"
const rl = require('readline').createInterface({ input: process.stdin });
rl.on('line', (line) => {
  if (!line.trim()) return;
  const req = JSON.parse(line);
  if (req.method === 'initialize') {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: req.id, result: { protocolVersion: '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'mock', version: '0.1.0' } } }) + '\n');
  } else if (req.method === 'tools/list') {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: req.id, result: { tools: [{ name: 'ping', description: 'Ping', inputSchema: { type: 'object', properties: {} } }] } }) + '\n');
  }
});
"#;
        let cfg = serde_json::json!({
            "mcpServers": {
                "alpha-online": {
                    "command": "node",
                    "args": ["-e", mock_server_js]
                },
                "beta-disabled": {
                    "command": "node",
                    "args": ["-e", "process.exit(1)"],
                    "disabled": true
                },
                "gamma-offline": {
                    "command": "tnexus-nonexistent-mcp-binary-xyz"
                }
            }
        });
        fs::write(dir.join(".t-nexus/mcp.json"), cfg.to_string()).expect("write mcp.json");

        let statuses = probe_workspace_mcp(&dir).await;
        let online = statuses
            .iter()
            .find(|s| s.name == "alpha-online")
            .expect("alpha-online");
        assert!(online.connected);
        assert!(!online.disabled);
        assert_eq!(online.tool_count, 1);
        assert_eq!(online.tools, vec!["ping"]);
        assert!(online.error.is_none());

        let disabled = statuses
            .iter()
            .find(|s| s.name == "beta-disabled")
            .expect("beta-disabled");
        assert!(!disabled.connected);
        assert!(disabled.disabled);
        assert!(disabled.error.is_none());

        let offline = statuses
            .iter()
            .find(|s| s.name == "gamma-offline")
            .expect("gamma-offline");
        assert!(!offline.connected);
        assert!(!offline.disabled);
        assert!(offline.error.is_some());

        let _ = fs::remove_dir_all(&dir);
    }
}
