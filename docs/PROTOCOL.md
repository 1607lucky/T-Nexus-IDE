# T-Nexus IDE JSON-RPC 2.0 Protocol

Transport: **Newline-delimited JSON (NDJSON)** over `stdin` / `stdout` of `tnexus-daemon`.
All logs from `tnexus-daemon` MUST go to `stderr`.

Canonical Rust definitions: `crates/core-protocol/src/lib.rs`.

---

## Requests (Client -> Daemon)

| Method | Params | Result | Notes |
| :--- | :--- | :--- | :--- |
| `system/health` | `{}` | `HealthStatus` | Verifies daemon liveness & version |
| `index/build` | `IndexBuildParams` | `IndexStats` | Incremental `blake3` + Tantivy index update |
| `index/search` | `IndexSearchParams` | `IndexSearchResult` | BM25 search across symbol, path, content |
| `chat/send` | `ChatSendParams` | `{ accepted, request_id }` | Streams deltas via `chat/chunk` notifications |
| `agent/run` | `AgentRunParams` | `{ accepted, request_id }` | Streams lifecycle via `agent/event` notifications (`plan_only`, `debug_mode`, `auto_run`) |
| `agent/approve` | `AgentApprovalParams` | `AgentApprovalResult` | Resolves a pending command approval request by `approval_id` |
| `agent/diagnostics` | `AgentDiagnosticsParams` | `AgentDiagnosticsResult` | Returns post-edit LSP diagnostics for a pending `diagnostics_requested` event |
| `mcp/status` | `McpStatusParams` | `McpStatusResult` | Probes configured stdio & HTTP/SSE MCP servers and reports live connectivity + tool counts |
| `request/cancel` | `RequestCancelParams` | `RequestCancelResult` | Cancels an active `chat/send` or `agent/run` request by `request_id` |
| `checkpoint/list` | `CheckpointListParams` | `CheckpointSummary[]` | Lists shadow snapshots newest-first |
| `checkpoint/restore` | `CheckpointRestoreParams` | `{ checkpoint_id, restored_files }` | Restores files to pre-edit state |
| `checkpoint/original` | `CheckpointOriginalParams` | `CheckpointOriginalResult` | Returns pre-edit snapshot content for native Diff review |
| `edit/inline` | `InlineEditParams` | `InlineEditResult` | Cmd+K selection rewrite |
| `completion/inline` | `InlineCompletionParams` | `InlineCompletionResult` | Tab ghost-text FIM completion |

---

## Notifications (Daemon -> Client)

| Method | Payload | Description |
| :--- | :--- | :--- |
| `chat/chunk` | `ChatChunkEvent` | Streaming text delta (`done: true` marks completion; `error` on failure) |
| `agent/event` | `AgentEvent` | Tagged `kind`: `tool_call`, `tool_result`, `checkpoint_created`, `command_approval_required`, `diagnostics_requested`, `reasoning_delta`, `text_delta`, `done`, `error` |
