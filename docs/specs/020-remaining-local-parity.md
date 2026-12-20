# Feature Spec: Remaining local Cursor-parity gaps

- **Status**: Implemented (pending user verification)
- **Owner**: Agent
- **Affected Crates / Packages**: `core-protocol`, `core-agent`, `core-pty`, `core-daemon`, `packages/extension`, `docs/PROTOCOL.md`, `docs/CURSOR_PARITY_GAPS.md`

## 1. Goal & Non-Goals

- **Goal**: Close remaining locally feasible gaps so the user can verify Cmd+K streaming, integrated-terminal Agent commands, interactive browser tools, MCP OAuth, Tab rewrite/portal, Auto routing, model-extracted memories, hunk decorations, and remote-host daemon indexing.
- **Non-Goals**: Cursor Cloud VMs, Slack/Teams SaaS, SSO/SCIM, hosted billing, a full Chromium CDP browser, and Windows/Linux sandboxes that match macOS `sandbox-exec` feature-for-feature.

## 2. Protocol & Public Interfaces

- `edit/inline` accepts optional `request_id`. When set, daemon streams `edit/inline_chunk` `{ request_id, delta, done, replacement?, error? }` and still returns `InlineEditResult`.
- `agent/event` adds `command_execute_requested` and `browser_action_requested`.
- `agent/commandResult` `{ command_id, exit_code, output }`
- `agent/browserResult` `{ action_id, output }`
- `memory/extract` `{ messages, config }` → `{ facts: string[] }`
- `completion/inline` result may set `replace_to_eol` when the suggestion rewrites the rest of the current line.
- Extension sets `TNEXUS_HOST_UI=1` so Agent `run_command` / browser tools wait for the VS Code host. Tests without that env keep the daemon PTY / `web_fetch` fallback.

## 3. Module Decomposition

New files: `core-protocol/src/host.rs`, `core-agent/src/host_bridge.rs`, `core-daemon/src/handlers/host.rs`, `packages/extension/src/{hostBridge,hostTerminal,hostBrowser,mcpOauth,inlinePrompt,editorExtras,memoryExtract}.ts`. Existing files stay ≤ 400 lines.

## 4. Failure Modes, Cancellation & Security

- Host waits honor `request/cancel` and command timeout; missing host replies fall back to PTY / fetch.
- Browser webview only loads `http(s)` URLs; click/type run inside the fetched document snapshot.
- MCP OAuth tokens go to SecretStorage and are merged as `Authorization: Bearer` at connect time.
- File tools still use `resolve_safe_path`; writes still checkpoint.

## 5. Test Plan

- Protocol codegen sync
- HostRegistry resolve/timeout unit test
- Existing daemon/agent e2e remain green without `TNEXUS_HOST_UI`
