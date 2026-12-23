use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;

use anyhow::{bail, Context, Result};
use reqwest::Client;
use serde_json::{json, Value};
use tokio_util::sync::CancellationToken;

use crate::mcp::client::McpToolInfo;

const HTTP_TIMEOUT: Duration = Duration::from_secs(20);
const MAX_MCP_OUTPUT_CHARS: usize = 16_000;

/// Streamable HTTP / SSE remote MCP client supporting custom headers / OAuth tokens,
/// `tools/list`, `tools/call`, `resources/list`, `resources/read`, and `prompts/list`.
pub struct HttpMcpClient {
    http: Client,
    url: String,
    headers: HashMap<String, String>,
    session_id: Option<String>,
    next_id: AtomicU64,
}

impl HttpMcpClient {
    pub async fn connect(
        url: &str,
        headers: HashMap<String, String>,
        cancel: &CancellationToken,
    ) -> Result<Self> {
        let http = Client::builder().timeout(HTTP_TIMEOUT).build()?;
        let mut client = Self {
            http,
            url: url.trim().to_string(),
            headers,
            session_id: None,
            next_id: AtomicU64::new(1),
        };
        let _ = client
            .rpc(
                "initialize",
                json!({
                    "protocolVersion": "2024-11-05",
                    "capabilities": {},
                    "clientInfo": { "name": "t-nexus-ide", "version": env!("CARGO_PKG_VERSION") }
                }),
                cancel,
            )
            .await?;
        let _ = client
            .notify("notifications/initialized", json!({}), cancel)
            .await;
        Ok(client)
    }

    pub async fn list_tools(&mut self, cancel: &CancellationToken) -> Result<Vec<McpToolInfo>> {
        let result = self.rpc("tools/list", json!({}), cancel).await?;
        let raw_tools = result
            .get("tools")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        Ok(raw_tools
            .into_iter()
            .filter_map(|item| {
                let name = item.get("name")?.as_str()?.to_string();
                let description = item
                    .get("description")
                    .and_then(Value::as_str)
                    .unwrap_or("")
                    .to_string();
                let input_schema = item
                    .get("inputSchema")
                    .cloned()
                    .unwrap_or_else(|| json!({ "type": "object", "properties": {} }));
                Some(McpToolInfo {
                    name,
                    description,
                    input_schema,
                })
            })
            .collect())
    }

    pub async fn call_tool(
        &mut self,
        name: &str,
        arguments: &Value,
        cancel: &CancellationToken,
    ) -> Result<String> {
        let result = self
            .rpc(
                "tools/call",
                json!({ "name": name, "arguments": arguments }),
                cancel,
            )
            .await?;
        let text = extract_text_content(&result);
        if result
            .get("isError")
            .and_then(Value::as_bool)
            .unwrap_or(false)
        {
            bail!("MCP tool `{name}` returned error: {text}");
        }
        Ok(text)
    }

    pub async fn read_resource(&mut self, uri: &str, cancel: &CancellationToken) -> Result<String> {
        let result = self
            .rpc("resources/read", json!({ "uri": uri }), cancel)
            .await?;
        Ok(extract_text_content(&result))
    }

    pub async fn list_prompts(&mut self, cancel: &CancellationToken) -> Result<Vec<String>> {
        let Ok(result) = self.rpc("prompts/list", json!({}), cancel).await else {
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

    pub async fn list_resources(&mut self, cancel: &CancellationToken) -> Result<Vec<String>> {
        let Ok(result) = self.rpc("resources/list", json!({}), cancel).await else {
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

    async fn notify(&self, method: &str, params: Value, cancel: &CancellationToken) -> Result<()> {
        let payload = json!({ "jsonrpc": "2.0", "method": method, "params": params });
        let mut req = self
            .http
            .post(&self.url)
            .header("Accept", "application/json, text/event-stream")
            .json(&payload);
        if let Some(sid) = &self.session_id {
            req = req.header("Mcp-Session-Id", sid.as_str());
        }
        for (k, v) in &self.headers {
            req = req.header(k.as_str(), v.as_str());
        }
        tokio::select! {
            _ = cancel.cancelled() => bail!("Cancelled"),
            res = req.send() => { let _ = res?; }
        }
        Ok(())
    }

    async fn rpc(
        &mut self,
        method: &str,
        params: Value,
        cancel: &CancellationToken,
    ) -> Result<Value> {
        let id = self.next_id.fetch_add(1, Ordering::Relaxed);
        let payload = json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params });
        let mut req = self
            .http
            .post(&self.url)
            .header("Accept", "application/json, text/event-stream")
            .json(&payload);
        if let Some(sid) = &self.session_id {
            req = req.header("Mcp-Session-Id", sid.as_str());
        }
        for (k, v) in &self.headers {
            req = req.header(k.as_str(), v.as_str());
        }

        let resp = tokio::select! {
            _ = cancel.cancelled() => bail!("Cancelled"),
            res = req.send() => res.with_context(|| format!("HTTP MCP request failed: {}", self.url))?,
        };
        if let Some(sid) = resp
            .headers()
            .get("mcp-session-id")
            .and_then(|v| v.to_str().ok())
        {
            self.session_id = Some(sid.to_string());
        }
        if !resp.status().is_success() {
            bail!("HTTP MCP returned {}", resp.status());
        }
        let body = tokio::select! {
            _ = cancel.cancelled() => bail!("Cancelled"),
            text = resp.text() => text.context("Failed to read HTTP MCP body")?,
        };
        parse_mcp_http_body(&body)
    }
}

pub fn parse_mcp_http_body(body: &str) -> Result<Value> {
    let trimmed = body.trim();
    if let Ok(val) = serde_json::from_str::<Value>(trimmed) {
        return unwrap_rpc_result(val);
    }
    for line in trimmed.lines() {
        if let Some(data) = line.trim().strip_prefix("data:") {
            if let Ok(val) = serde_json::from_str::<Value>(data.trim()) {
                return unwrap_rpc_result(val);
            }
        }
    }
    bail!("Unparseable HTTP/SSE MCP response")
}

fn unwrap_rpc_result(val: Value) -> Result<Value> {
    if let Some(err) = val.get("error") {
        bail!("MCP server error: {err}");
    }
    Ok(val.get("result").cloned().unwrap_or(Value::Null))
}

fn extract_text_content(result: &Value) -> String {
    let mut combined = if let Some(arr) = result.get("content").and_then(Value::as_array) {
        let parts: Vec<String> = arr
            .iter()
            .filter_map(|item| item.get("text").and_then(Value::as_str).map(String::from))
            .collect();
        if !parts.is_empty() {
            parts.join("\n")
        } else {
            result.to_string()
        }
    } else {
        result.to_string()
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_json_and_sse_mcp_responses() {
        let json_body = r#"{"jsonrpc":"2.0","id":1,"result":{"tools":[{"name":"ping"}]}}"#;
        let res = parse_mcp_http_body(json_body).unwrap();
        assert_eq!(res["tools"][0]["name"], "ping");

        let sse_body =
            "event: message\ndata: {\"jsonrpc\":\"2.0\",\"id\":2,\"result\":{\"ok\":true}}\n\n";
        let res2 = parse_mcp_http_body(sse_body).unwrap();
        assert_eq!(res2["ok"], true);
    }
}
