pub mod client;
pub mod config;
pub mod http_client;
mod resources;
pub mod status;

use std::collections::HashMap;
use std::path::Path;

use anyhow::{bail, Context, Result};
use serde_json::{json, Value};
use tokio_util::sync::CancellationToken;
use tracing::{info, warn};

use crate::mcp::client::{McpClient, McpToolInfo};
use crate::mcp::config::load_mcp_config;
use crate::mcp::http_client::HttpMcpClient;

enum ConnectedMcpClient {
    Stdio(Box<McpClient>),
    Http(Box<HttpMcpClient>),
}

impl ConnectedMcpClient {
    async fn list_tools(&mut self, cancel: &CancellationToken) -> Result<Vec<McpToolInfo>> {
        match self {
            Self::Stdio(c) => c.list_tools(cancel).await,
            Self::Http(c) => c.list_tools(cancel).await,
        }
    }

    async fn call_tool(
        &mut self,
        name: &str,
        args: &Value,
        cancel: &CancellationToken,
    ) -> Result<String> {
        match self {
            Self::Stdio(c) => c.call_tool(name, args, cancel).await,
            Self::Http(c) => c.call_tool(name, args, cancel).await,
        }
    }

    async fn list_resources(&mut self, cancel: &CancellationToken) -> Vec<String> {
        match self {
            Self::Stdio(c) => c.list_resources(cancel).await.unwrap_or_default(),
            Self::Http(c) => c.list_resources(cancel).await.unwrap_or_default(),
        }
    }

    async fn read_resource(&mut self, uri: &str, cancel: &CancellationToken) -> Result<String> {
        match self {
            Self::Stdio(c) => c.read_resource(uri, cancel).await,
            Self::Http(c) => c.read_resource(uri, cancel).await,
        }
    }

    async fn list_prompts(&mut self, cancel: &CancellationToken) -> Vec<String> {
        match self {
            Self::Stdio(c) => c.list_prompts(cancel).await.unwrap_or_default(),
            Self::Http(c) => c.list_prompts(cancel).await.unwrap_or_default(),
        }
    }
}

struct RegisteredMcpTool {
    server_name: String,
    raw_name: String,
    info: McpToolInfo,
}

/// Manages stdio and remote HTTP/SSE MCP servers and their discovered tools for an Agent run.
#[derive(Default)]
pub struct McpToolManager {
    clients: HashMap<String, ConnectedMcpClient>,
    tools: HashMap<String, RegisteredMcpTool>,
    ordered_names: Vec<String>,
}

impl McpToolManager {
    pub async fn connect_workspace(workspace_root: &Path, cancel: &CancellationToken) -> Self {
        let cfg = match load_mcp_config(workspace_root) {
            Ok(Some(c)) => c,
            Ok(None) => return Self::default(),
            Err(err) => {
                warn!("Ignoring invalid MCP config: {err:#}");
                return Self::default();
            }
        };

        let mut manager = Self::default();
        let mut server_names: Vec<String> = cfg.mcp_servers.keys().cloned().collect();
        server_names.sort();

        for server_name in server_names {
            if cancel.is_cancelled() {
                break;
            }
            let Some(server_cfg) = cfg.mcp_servers.get(&server_name) else {
                continue;
            };
            if server_cfg.disabled {
                continue;
            }

            manager
                .attach_server(workspace_root, &server_name, server_cfg, cancel)
                .await;
        }
        manager
    }

    async fn attach_server(
        &mut self,
        workspace_root: &Path,
        server_name: &str,
        server_cfg: &config::McpServerConfig,
        cancel: &CancellationToken,
    ) {
        let Some(mut client) =
            connect_mcp_client(workspace_root, server_name, server_cfg, cancel).await
        else {
            return;
        };

        let listed = match client.list_tools(cancel).await {
            Ok(t) => t,
            Err(err) => {
                warn!("Failed to list tools from MCP server `{server_name}`: {err:#}");
                return;
            }
        };

        info!(
            "Connected MCP server `{server_name}` ({} tool(s))",
            listed.len()
        );
        self.register_listed_tools(server_name, server_cfg, listed);
        self.clients.insert(server_name.to_string(), client);
    }

    fn register_listed_tools(
        &mut self,
        server_name: &str,
        server_cfg: &config::McpServerConfig,
        listed: Vec<McpToolInfo>,
    ) {
        for tool in listed {
            if server_cfg
                .disabled_tools
                .iter()
                .any(|name| name == &tool.name)
            {
                continue;
            }
            let qualified = qualify_tool_name(server_name, &tool.name);
            if !self.tools.contains_key(&qualified) {
                self.ordered_names.push(qualified.clone());
            }
            self.tools.insert(
                qualified,
                RegisteredMcpTool {
                    server_name: server_name.to_string(),
                    raw_name: tool.name.clone(),
                    info: tool,
                },
            );
        }
    }

    pub fn tool_definitions(&self) -> Vec<Value> {
        self.ordered_names
            .iter()
            .filter_map(|name| {
                let entry = self.tools.get(name)?;
                Some(json!({
                    "type": "function",
                    "function": {
                        "name": name,
                        "description": format!(
                            "[MCP:{}] {}",
                            entry.server_name,
                            entry.info.description
                        ),
                        "parameters": entry.info.input_schema
                    }
                }))
            })
            .collect()
    }

    pub fn is_mcp_tool(&self, tool_name: &str) -> bool {
        self.tools.contains_key(tool_name)
    }

    pub fn describe_tool(&self, qualified_name: &str) -> Option<(&str, &str, &str)> {
        let entry = self.tools.get(qualified_name)?;
        Some((&entry.server_name, &entry.raw_name, &entry.info.description))
    }

    pub fn has_connected_servers(&self) -> bool {
        !self.clients.is_empty()
    }

    pub async fn call_tool(
        &mut self,
        qualified_name: &str,
        args: &Value,
        cancel: &CancellationToken,
    ) -> Result<String> {
        let (server_name, raw_name) = match self.tools.get(qualified_name) {
            Some(entry) => (entry.server_name.clone(), entry.raw_name.clone()),
            None => bail!("Unknown MCP tool: {qualified_name}"),
        };

        let client = self
            .clients
            .get_mut(&server_name)
            .with_context(|| format!("MCP server `{server_name}` is not connected"))?;
        client.call_tool(&raw_name, args, cancel).await
    }
}

pub fn qualify_tool_name(server_name: &str, tool_name: &str) -> String {
    format!(
        "mcp__{}__{}",
        sanitize_ident(server_name),
        sanitize_ident(tool_name)
    )
}

fn sanitize_ident(raw: &str) -> String {
    raw.chars()
        .map(|c| {
            if c.is_ascii_alphanumeric() || c == '_' || c == '-' {
                c
            } else {
                '_'
            }
        })
        .collect()
}

async fn connect_mcp_client(
    workspace_root: &Path,
    server_name: &str,
    server_cfg: &config::McpServerConfig,
    cancel: &CancellationToken,
) -> Option<ConnectedMcpClient> {
    if let Some(url) = server_cfg
        .url
        .as_deref()
        .map(str::trim)
        .filter(|u| !u.is_empty())
    {
        return match HttpMcpClient::connect(url, server_cfg.headers.clone(), cancel).await {
            Ok(c) => Some(ConnectedMcpClient::Http(Box::new(c))),
            Err(err) => {
                warn!("Failed to connect remote MCP server `{server_name}`: {err:#}");
                None
            }
        };
    }
    match McpClient::connect(workspace_root, server_cfg, cancel).await {
        Ok(c) => Some(ConnectedMcpClient::Stdio(Box::new(c))),
        Err(err) => {
            warn!("Failed to connect MCP server `{server_name}`: {err:#}");
            None
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn qualifies_and_sanitizes_tool_names() {
        assert_eq!(
            qualify_tool_name("my.server", "read/item"),
            "mcp__my_server__read_item"
        );
    }

    #[tokio::test]
    async fn connects_mock_stdio_mcp_server_and_executes_tool() {
        let dir = std::env::temp_dir().join(format!("tnexus-mcp-e2e-{}", std::process::id()));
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
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: req.id, result: { tools: [{ name: 'echo', description: 'Echo text', inputSchema: { type: 'object', properties: { text: { type: 'string' } }, required: ['text'] } }] } }) + '\n');
  } else if (req.method === 'tools/call') {
    const txt = (req.params && req.params.arguments && req.params.arguments.text) || '';
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: req.id, result: { content: [{ type: 'text', text: 'echo: ' + txt }] } }) + '\n');
  }
});
"#;
        let cfg = json!({
            "mcpServers": {
                "demo": {
                    "command": "node",
                    "args": ["-e", mock_server_js]
                }
            }
        });
        fs::write(dir.join(".t-nexus/mcp.json"), cfg.to_string()).expect("write mcp.json");

        let cancel = CancellationToken::new();
        let mut mgr = McpToolManager::connect_workspace(&dir, &cancel).await;

        assert!(mgr.is_mcp_tool("mcp__demo__echo"));
        let defs = mgr.tool_definitions();
        assert!(defs
            .iter()
            .any(|d| d["function"]["name"] == "mcp__demo__echo"));

        let out = mgr
            .call_tool(
                "mcp__demo__echo",
                &json!({ "text": "hello-tnexus" }),
                &cancel,
            )
            .await
            .expect("mcp tool call should succeed");
        assert_eq!(out, "echo: hello-tnexus");

        let _ = fs::remove_dir_all(&dir);
    }
}
