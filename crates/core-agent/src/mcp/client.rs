use std::path::Path;
use std::process::Stdio;
use std::time::Duration;

use anyhow::{bail, Context, Result};
use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin, ChildStdout, Command};
use tokio_util::sync::CancellationToken;

use crate::mcp::config::McpServerConfig;

const MCP_PROTOCOL_VERSION: &str = "2024-11-05";
const MCP_RPC_TIMEOUT_SECS: u64 = 30;
const MAX_MCP_OUTPUT_CHARS: usize = 16_000;

#[derive(Debug, Clone)]
pub struct McpToolInfo {
    pub name: String,
    pub description: String,
    pub input_schema: Value,
}

pub struct McpClient {
    child: Child,
    stdin: ChildStdin,
    stdout: BufReader<ChildStdout>,
    next_id: u64,
}

impl Drop for McpClient {
    fn drop(&mut self) {
        if let Some(pid) = self.child.id() {
            #[cfg(unix)]
            {
                let pgid = format!("-{pid}");
                let _ = std::process::Command::new("kill")
                    .args(["-KILL", &pgid])
                    .stdin(Stdio::null())
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .spawn();
            }
            #[cfg(windows)]
            {
                let _ = std::process::Command::new("taskkill")
                    .args(["/PID", &pid.to_string(), "/T", "/F"])
                    .stdin(Stdio::null())
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .spawn();
            }
        }
        let _ = self.child.start_kill();
    }
}

impl McpClient {
    pub async fn connect(
        workspace_root: &Path,
        cfg: &McpServerConfig,
        cancel: &CancellationToken,
    ) -> Result<Self> {
        let mut cmd = Command::new(&cfg.command);
        #[cfg(unix)]
        cmd.process_group(0);
        if !cfg.env.contains_key("PATH") {
            if let Some(path) = tnexus_pty::enriched_path() {
                cmd.env("PATH", path);
            }
        }
        cmd.args(&cfg.args)
            .envs(&cfg.env)
            .current_dir(workspace_root)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .kill_on_drop(true);

        let mut child = cmd
            .spawn()
            .with_context(|| format!("Failed to spawn MCP server `{}`", cfg.command))?;
        let stdin = child
            .stdin
            .take()
            .context("MCP server child missing stdin pipe")?;
        let stdout = child
            .stdout
            .take()
            .context("MCP server child missing stdout pipe")?;

        let mut client = Self {
            child,
            stdin,
            stdout: BufReader::new(stdout),
            next_id: 1,
        };

        client.handshake(cancel).await?;
        Ok(client)
    }

    async fn handshake(&mut self, cancel: &CancellationToken) -> Result<()> {
        let init_params = json!({
            "protocolVersion": MCP_PROTOCOL_VERSION,
            "capabilities": {},
            "clientInfo": {
                "name": "t-nexus-ide",
                "version": env!("CARGO_PKG_VERSION")
            }
        });
        let _ = self.request("initialize", init_params, cancel).await?;
        self.notify("notifications/initialized", json!({})).await?;
        Ok(())
    }

    pub async fn list_tools(&mut self, cancel: &CancellationToken) -> Result<Vec<McpToolInfo>> {
        let result = self.request("tools/list", json!({}), cancel).await?;
        let Some(items) = result.get("tools").and_then(Value::as_array) else {
            return Ok(Vec::new());
        };

        let mut out = Vec::with_capacity(items.len());
        for item in items {
            let Some(name) = item.get("name").and_then(Value::as_str) else {
                continue;
            };
            let description = item
                .get("description")
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            let input_schema = item
                .get("inputSchema")
                .cloned()
                .unwrap_or_else(|| json!({ "type": "object", "properties": {} }));
            out.push(McpToolInfo {
                name: name.to_string(),
                description,
                input_schema,
            });
        }
        Ok(out)
    }

    pub async fn list_resources(&mut self, cancel: &CancellationToken) -> Result<Vec<String>> {
        let Ok(result) = self.request("resources/list", json!({}), cancel).await else {
            return Ok(Vec::new());
        };
        Ok(result
            .get("resources")
            .and_then(Value::as_array)
            .map(|arr| {
                arr.iter()
                    .filter_map(|r| r.get("uri").and_then(Value::as_str).map(String::from))
                    .collect()
            })
            .unwrap_or_default())
    }

    pub async fn read_resource(&mut self, uri: &str, cancel: &CancellationToken) -> Result<String> {
        let result = self
            .request("resources/read", json!({ "uri": uri }), cancel)
            .await?;
        Ok(extract_tool_output(&result))
    }

    pub async fn list_prompts(&mut self, cancel: &CancellationToken) -> Result<Vec<String>> {
        let Ok(result) = self.request("prompts/list", json!({}), cancel).await else {
            return Ok(Vec::new());
        };
        Ok(result
            .get("prompts")
            .and_then(Value::as_array)
            .map(|arr| {
                arr.iter()
                    .filter_map(|r| r.get("name").and_then(Value::as_str).map(String::from))
                    .collect()
            })
            .unwrap_or_default())
    }

    pub async fn call_tool(
        &mut self,
        name: &str,
        arguments: &Value,
        cancel: &CancellationToken,
    ) -> Result<String> {
        let params = json!({
            "name": name,
            "arguments": arguments
        });
        let result = self.request("tools/call", params, cancel).await?;
        let is_error = result
            .get("isError")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        let text = extract_tool_output(&result);

        if is_error {
            bail!("MCP tool `{name}` returned error: {text}");
        }
        Ok(text)
    }

    async fn notify(&mut self, method: &str, params: Value) -> Result<()> {
        let frame = json!({
            "jsonrpc": "2.0",
            "method": method,
            "params": params
        });
        let mut line = serde_json::to_string(&frame)?;
        line.push('\n');
        self.stdin
            .write_all(line.as_bytes())
            .await
            .with_context(|| format!("Failed to write MCP notification `{method}`"))?;
        self.stdin.flush().await?;
        Ok(())
    }

    async fn request(
        &mut self,
        method: &str,
        params: Value,
        cancel: &CancellationToken,
    ) -> Result<Value> {
        let id = self.next_id;
        self.next_id += 1;

        let frame = json!({
            "jsonrpc": "2.0",
            "id": id,
            "method": method,
            "params": params
        });
        let mut line = serde_json::to_string(&frame)?;
        line.push('\n');
        self.stdin
            .write_all(line.as_bytes())
            .await
            .with_context(|| format!("Failed to send MCP request `{method}`"))?;
        self.stdin.flush().await?;

        let timeout = Duration::from_secs(MCP_RPC_TIMEOUT_SECS);
        tokio::select! {
            _ = cancel.cancelled() => bail!("Cancelled"),
            _ = tokio::time::sleep(timeout) => {
                bail!("MCP request `{method}` timed out after {MCP_RPC_TIMEOUT_SECS}s")
            }
            res = self.read_response(id) => res,
        }
    }

    async fn read_response(&mut self, expected_id: u64) -> Result<Value> {
        let mut line = String::new();
        loop {
            line.clear();
            let bytes = self.stdout.read_line(&mut line).await?;
            if bytes == 0 {
                bail!("MCP server closed stdout unexpectedly");
            }
            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }
            let msg: Value = match serde_json::from_str(trimmed) {
                Ok(v) => v,
                Err(_) => continue,
            };
            if msg.get("id").and_then(Value::as_u64) != Some(expected_id) {
                continue;
            }
            if let Some(err) = msg.get("error") {
                let err_msg = err
                    .get("message")
                    .and_then(Value::as_str)
                    .unwrap_or("Unknown MCP error");
                bail!("MCP RPC error: {err_msg}");
            }
            return Ok(msg.get("result").cloned().unwrap_or(Value::Null));
        }
    }
}

fn extract_tool_output(result: &Value) -> String {
    let mut parts = Vec::new();
    if let Some(items) = result.get("content").and_then(Value::as_array) {
        for item in items {
            if let Some(text) = item.get("text").and_then(Value::as_str) {
                parts.push(text.to_string());
            } else {
                parts.push(item.to_string());
            }
        }
    }

    let mut combined = if parts.is_empty() {
        result.to_string()
    } else {
        parts.join("\n")
    };

    if combined.len() > MAX_MCP_OUTPUT_CHARS {
        let mut end = MAX_MCP_OUTPUT_CHARS;
        while !combined.is_char_boundary(end) {
            end -= 1;
        }
        combined.truncate(end);
        combined.push_str("\n... [output truncated]");
    }
    combined
}
