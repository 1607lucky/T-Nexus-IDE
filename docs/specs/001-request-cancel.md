# Feature Spec: Request Cancellation (`request/cancel`) & UI Stop Button

- **Status**: Implemented
- **Owner**: Antigravity
- **Affected Crates / Packages**: `core-protocol`, `core-pty`, `core-llm`, `core-agent`, `core-daemon`, `packages/extension`, `packages/webview-ui`, `docs/PROTOCOL.md`

## 1. Goal & Non-Goals

- **Goal**:
  - Support immediate mid-flight cancellation of long-running streaming/autonomous requests (`chat/send`, `agent/run`) via a JSON-RPC 2.0 `request/cancel` method.
  - Abort active LLM HTTP streams, stop the `AgentRunner` loop between or during steps, and terminate running `core-pty` child processes cleanly without leaking zombie processes.
  - Expose a **Stop** button in the Webview UI `Composer` while a request is in progress, wired through the VS Code extension bridge to `tnexus-daemon`.
- **Non-Goals**:
  - Cancelling short synchronous RPCs (`system/health`, `checkpoint/list`, `checkpoint/restore`, `index/search`).
  - Automatically rolling back already-written files on cancel (existing checkpoints remain available for manual rollback).

## 2. Protocol & Public Interfaces

### JSON-RPC Method

| Method | Params | Result | Notes |
| :--- | :--- | :--- | :--- |
| `request/cancel` | `RequestCancelParams` | `RequestCancelResult` | Idempotent; returns `cancelled: false` if `request_id` is unknown or already finished |

### Rust Protocol Types (`crates/core-protocol/src/rpc.rs`)

```rust
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RequestCancelParams {
    pub request_id: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RequestCancelResult {
    pub request_id: String,
    pub cancelled: bool,
}
```

### Cancellation Lifecycle Notifications

- `chat/send`: when cancelled, stops streaming immediately and emits a terminal `chat/chunk` notification with `delta: ""`, `done: true`, `error: Some("Cancelled")`.
- `agent/run`: when cancelled, stops the ReAct loop / active tool immediately and emits `AgentEventKind::Error { message: "Cancelled" }` followed by `AgentEventKind::Done`.

### Core Rust Interfaces

- `core-pty`:
  - `CommandResult` gains `pub cancelled: bool`.
  - `run_workspace_command_cancellable(workspace_root: &Path, command: &str, timeout_secs: u64, cancel: CancellationToken) -> Result<CommandResult>`.
- `core-llm`:
  - `LlmClient::stream_chat_cancellable(&self, config, messages, cancel, on_delta) -> Result<()>`
  - `LlmClient::chat_with_tools_cancellable(&self, config, messages, tools, cancel) -> Result<LlmToolResponse>`
- `core-agent`:
  - `AgentRunner::run_cancellable(&self, params, cancel, emit)`
- `core-daemon`:
  - `CancellationRegistry` (in `crates/core-daemon/src/cancel.rs`) mapping `request_id -> CancellationToken` with RAII `CancelGuard` cleanup on drop.

## 3. Module Decomposition

Every modified or created file stays well under the 400-line hard limit and 80-line function target:

- `crates/core-protocol/src/rpc.rs`: Add `RequestCancelParams` and `RequestCancelResult`.
- `crates/core-pty/src/lib.rs`: Spawn child with `kill_on_drop(true)`, pipe stdout/stderr readers, `tokio::select!` on completion / timeout / `cancel.cancelled()`, kill & reap on cancel/timeout.
- `crates/core-llm/src/lib.rs`: `tokio::select!` cancellation in `stream_chat_cancellable` and `chat_with_tools_cancellable`.
- `crates/core-agent/src/runner.rs`, `tools/mod.rs`, `tools/system.rs`: Thread `CancellationToken` through `AgentRunner` loop, mock mode, and `run_command` tool.
- `crates/core-daemon/src/cancel.rs`: New focused module (~60 lines) owning `CancellationRegistry` and `CancelGuard`.
- `crates/core-daemon/src/handlers/{mod.rs,chat.rs,agent.rs}`: Route `request/cancel`, register/unregister `CancelGuard` per `request_id`.
- `packages/extension/src/chatViewProvider.ts`: Relay `request/cancel` webview messages to daemon.
- `packages/webview-ui/src/hooks/{useNexusSession.ts,sessionEvents.ts}`: Add `cancelActiveRequest()` and split pure event reducers to keep functions concise (0 ESLint warnings).
- `packages/webview-ui/src/components/Composer.tsx`, `App.tsx`, `styles.css`: Render interactive **Stop** button while `busy` is true.
- `docs/PROTOCOL.md`: Document `request/cancel`.

## 4. Failure Modes, Cancellation & Security

- **Idempotency**: Calling `request/cancel` for an already-completed or unknown `request_id` returns `{ request_id, cancelled: false }` without error.
- **No Leak**: `CancelGuard` removes the `request_id` entry in `Drop`, guaranteeing cleanup even on early return or error.
- **Process Cleanup**: `core-pty` sets `kill_on_drop(true)`, explicitly calls `child.kill().await` and `child.wait().await` on cancel/timeout, and aborts stdout/stderr reader tasks.
- **No Silent Swallowing**: Extension surfaces RPC cancel errors cleanly via error logging/UI state without empty `catch` blocks.

## 5. Test Plan

1. `core-pty`: Unit test cancelling a long-running sleep command (`sleep 30`) via `CancellationToken` completes in `< 2s` with `res.cancelled == true`.
2. `core-agent`: Unit test running `AgentRunner::run_cancellable` with an already-cancelled or mid-flight cancelled token emits `Error("Cancelled")` and `Done` promptly.
3. `core-daemon`: Unit tests for `CancellationRegistry` (register -> cancel returns `true` and flips token; second cancel / after guard drop returns `false`).
4. Full gate check: `npm run fmt && npm run verify` (0 errors, 0 warnings across all 8 gates).
