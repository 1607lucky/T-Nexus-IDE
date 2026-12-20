use anyhow::{bail, Context, Result};
use serde_json::Value;
use tokio_util::sync::CancellationToken;

use super::McpToolManager;

impl McpToolManager {
    pub async fn list_all_resources(&mut self, cancel: &CancellationToken) -> Result<String> {
        let mut lines = Vec::new();
        let names: Vec<String> = self.clients.keys().cloned().collect();
        for name in names {
            if let Some(client) = self.clients.get_mut(&name) {
                for uri in client.list_resources(cancel).await {
                    lines.push(format!("{name}: {uri}"));
                }
            }
        }
        if lines.is_empty() {
            Ok("No MCP resources found.".to_string())
        } else {
            Ok(lines.join("\n"))
        }
    }

    pub async fn read_resource(
        &mut self,
        args: &Value,
        cancel: &CancellationToken,
    ) -> Result<String> {
        let uri = args
            .get("uri")
            .and_then(Value::as_str)
            .context("Missing `uri`")?;
        let server = args.get("server").and_then(Value::as_str);
        if let Some(name) = server {
            let client = self
                .clients
                .get_mut(name)
                .with_context(|| format!("MCP server `{name}` is not connected"))?;
            return client.read_resource(uri, cancel).await;
        }
        let names: Vec<String> = self.clients.keys().cloned().collect();
        for name in names {
            if let Some(client) = self.clients.get_mut(&name) {
                if let Ok(text) = client.read_resource(uri, cancel).await {
                    return Ok(text);
                }
            }
        }
        bail!("Failed to read MCP resource {uri}")
    }

    pub async fn list_all_prompts(&mut self, cancel: &CancellationToken) -> Result<String> {
        let mut lines = Vec::new();
        let names: Vec<String> = self.clients.keys().cloned().collect();
        for name in names {
            if let Some(client) = self.clients.get_mut(&name) {
                for prompt in client.list_prompts(cancel).await {
                    lines.push(format!("{name}: {prompt}"));
                }
            }
        }
        if lines.is_empty() {
            Ok("No MCP prompts found.".to_string())
        } else {
            Ok(lines.join("\n"))
        }
    }
}
