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

    let mut results = Vec::with_capacity(names.len());
    for name in names {
        let Some(server_cfg) = cfg.mcp_servers.get(&name) else {
            continue;
        };
        results.push(probe_single_server(workspace_root, &name, server_cfg).await);
    }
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
