# Feature Spec: Agent Streaming Tools, Reasoning Foldout, Review Bar & `@diagnostics`

- **Status**: Implemented
- **Owner**: Antigravity
- **Affected Crates / Packages**: `core-protocol`, `core-llm`, `core-agent`, `packages/shared-protocol`, `packages/extension`, `packages/webview-ui`, `docs/PROTOCOL.md`

## 1. Goal & Non-Goals

- **Goal**:
  - Upgrade `AgentRunner` to stream LLM text deltas, reasoning/thinking deltas (`reasoning_content`), and incremental OpenAI tool calls over SSE in real time.
  - Render collapsible **Thinking** blocks in `MessageItem`.
  - Include `file_path` in `AgentEventKind::CheckpointCreated` and display a Cursor-style **Review Bar** above the Composer listing modified files with click-to-open, per-file **Undo** (rollback checkpoint), and **Keep All**.
  - Support `@diagnostics` in the Composer `@` menu to inject live VS Code LSP Error/Warning diagnostics (`vscode.languages.getDiagnostics()`).
- **Non-Goals**:
  - Full inline editor hunk decorations / CodeLens (scheduled for a dedicated editor-diff sprint).
  - Automatic background LSP polling loop inside Rust daemon.

## 2. Protocol & Public Interfaces

### Rust Protocol Changes (`crates/core-protocol/src/agent.rs`)

- Add `AgentEventKind::ReasoningDelta { delta: String }`.
- Extend `AgentEventKind::CheckpointCreated` with optional `file_path: Option<String>`.
- Regenerate `packages/shared-protocol/generated.ts` via `npm run codegen:protocol` and update `docs/PROTOCOL.md`.

### `core-llm` Streaming Tool-Call API (`crates/core-llm/src/stream_tools.rs`)

- `LlmClient::stream_chat_with_tools_cancellable(&self, config, messages, tools, cancel, on_text, on_reasoning) -> Result<LlmToolResponse>`
- Accumulates OpenAI SSE `delta.tool_calls[]` chunks by `index` (`id`, `type`, `function.name`, `function.arguments`).

## 3. Module Decomposition

Every file stays under 300 lines and every function stays under 80 lines:

- `crates/core-protocol/src/agent.rs`: Add `ReasoningDelta` and optional `file_path` on `CheckpointCreated`.
- `crates/core-llm/src/stream_tools.rs`: Dedicated SSE parser & tool-call accumulator + deterministic unit tests.
- `crates/core-llm/src/lib.rs`: Expose `stream_chat_with_tools_cancellable`.
- `crates/core-agent/src/runner.rs` & `tools/fs.rs`: Switch Agent loop to streaming tool calls, emit `ReasoningDelta` and `TextDelta` live, and populate `file_path` on `CheckpointCreated`.
- `packages/extension/src/contextBridge.ts` & `chatViewProvider.ts`: Add `collectWorkspaceDiagnostics()` and `editor/openFile`.
- `packages/webview-ui/src/components/ReviewBar.tsx`: Changed-files review bar above Composer.
- `packages/webview-ui/src/components/{MessageItem,Composer}.tsx` & `hooks/{sessionEvents,useNexusSession}.ts`: Render Thinking foldout, wire `@diagnostics`, and track review items.

## 4. Failure Modes, Cancellation & Security

- **Cancellation**: SSE loop selects on `cancel.cancelled()` on every chunk, aborting immediately on Stop.
- **Diagnostics Bounds**: `collectWorkspaceDiagnostics()` caps output at 25 entries and 12,000 characters.
- **Path Safety**: `editor/openFile` resolves relative to `workspaceRoot` and rejects paths escaping the workspace.

## 5. Test Plan

1. `core-llm`: Unit tests for SSE tool-call chunk accumulation (`ToolCallAccumulator`) and `reasoning_content` + `content` delta parsing.
2. `core-protocol`: `ts_export::generated_ts_is_in_sync` verifies `packages/shared-protocol/generated.ts` matches Rust definitions.
3. Full 9-gate check: `npm run fmt && npm run verify` (0 errors, 0 warnings).
