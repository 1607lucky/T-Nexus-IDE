# Feature Spec: MCP (Model Context Protocol) Stdio Client in `core-agent`

- **Status**: Implemented
- **Owner**: Antigravity
- **Affected Crates / Packages**: `core-agent`, `docs/ARCHITECTURE.md`

## 1. Goal & Non-Goals

- **Goal**:
  - Load workspace MCP server configurations from `<workspace>/.t-nexus/mcp.json`.
  - Spawn configured stdio MCP servers using newline-delimited JSON-RPC 2.0, perform the MCP `initialize` / `notifications/initialized` handshake, and discover tools via `tools/list`.
  - Register discovered external MCP tools alongside built-in tools in `AgentRunner`'s ReAct tool-calling loop, routing `tools/call` back to the owning MCP server.
  - Respect `CancellationToken`, per-call timeouts, output truncation bounds, and clean child-process shutdown on drop.
- **Non-Goals**:
  - HTTP/SSE remote MCP transports (stdio only in this iteration).
  - MCP Resources or Prompts primitives (Tools only in this iteration).
  - Long-lived cross-request MCP server pooling (servers are scoped to an `AgentRunner` run for clean isolation and cancellation).

## 2. Protocol & Public Interfaces

### Workspace Configuration (`.t-nexus/mcp.json`)

```json
{
  "mcpServers": {
    "example": {
      "command": "node",
      "args": ["server.js"],
      "env": { "API_TOKEN": "..." },
      "disabled": false
    }
  }
}
```

### Tool Naming Convention

External tools are registered with OpenAI-compatible function names:
`mcp__<sanitized_server_name>__<sanitized_tool_name>`

This prevents name collisions with built-in tools (`read_file`, `edit_file`, `run_command`, etc.) and between multiple MCP servers.

### Core Rust Interfaces (`crates/core-agent/src/mcp/`)

- `McpConfig` / `McpServerConfig` / `load_mcp_config(workspace_root: &Path) -> Result<Option<McpConfig>>`
- `McpClient`:
  - `connect(workspace_root: &Path, cfg: &McpServerConfig, cancel: &CancellationToken) -> Result<Self>`
  - `list_tools(&mut self, cancel: &CancellationToken) -> Result<Vec<McpToolInfo>>`
  - `call_tool(&mut self, name: &str, arguments: &Value, cancel: &CancellationToken) -> Result<String>`
- `McpToolManager`:
  - `connect_workspace(workspace_root: &Path, cancel: &CancellationToken) -> Self`
  - `tool_definitions(&self) -> Vec<Value>`
  - `is_mcp_tool(&self, tool_name: &str) -> bool`
  - `call_tool(&mut self, qualified_name: &str, args: &Value, cancel: &CancellationToken) -> Result<String>`

## 3. Module Decomposition

Every file stays well under the 300-line warning threshold and 80-line function target:

- `crates/core-agent/src/mcp/config.rs`: Config structs and `.t-nexus/mcp.json` loader.
- `crates/core-agent/src/mcp/client.rs`: Stdio JSON-RPC 2.0 MCP client (`initialize`, `tools/list`, `tools/call`) with timeout & cancellation.
- `crates/core-agent/src/mcp/mod.rs`: `McpToolManager` lifecycle, tool namespacing, OpenAI tool schema adaptation, and routing.
- `crates/core-agent/src/runner.rs`: Connect `McpToolManager` at run start, merge tool definitions, and dispatch MCP tool calls inside `run_tool_calls`.
- `crates/core-agent/src/lib.rs`: Expose `pub mod mcp`.

## 4. Failure Modes, Cancellation & Security

- **Fault Isolation**: Missing `.t-nexus/mcp.json` is a zero-cost no-op. If a configured server fails to spawn or handshake, a warning is logged to `stderr` via `tracing::warn!` and the remaining servers and built-in tools continue normally.
- **Cancellation & Timeout**: Every MCP JSON-RPC round-trip (`initialize`, `tools/list`, `tools/call`) uses `tokio::select!` against `CancellationToken` and a 30-second timeout.
- **Process Cleanup**: All MCP child processes are spawned with `kill_on_drop(true)` and `stderr(Stdio::null())` so they never pollute daemon stdout/stderr or leak after a run ends.
- **Output Bounds**: Tool outputs are truncated at 16,000 bytes on a valid UTF-8 boundary.

## 5. Test Plan

1. Config parsing unit tests (`mcp/config.rs`): missing file returns `Ok(None)`; valid JSON parses servers, args, env, and `disabled` flags.
2. Tool namespacing & schema conversion unit tests (`mcp/mod.rs`).
3. End-to-end stdio MCP test (`mcp/mod.rs`): spawn a self-contained mock stdio MCP server via `node -e` in a temp workspace with `.t-nexus/mcp.json`, verify `connect_workspace` discovers the tool via `tools/list`, emits OpenAI tool definition, and executes `tools/call` returning the expected text.
4. Full gate check: `npm run fmt && npm run verify` passes with 0 errors and 0 warnings.
