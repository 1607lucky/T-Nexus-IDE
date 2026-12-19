# Feature Spec: Rust -> TypeScript Protocol Codegen (`ts-rs`)

- **Status**: Implemented
- **Owner**: Antigravity
- **Affected Crates / Packages**: `core-protocol`, `packages/shared-protocol`, `packages/extension`, `packages/webview-ui`, `scripts/verify.sh`, `package.json`

## 1. Goal & Non-Goals

- **Goal**:
  - Make `crates/core-protocol` the single source of truth for all JSON-RPC 2.0 request, response, and notification types across Rust and TypeScript.
  - Derive `ts_rs::TS` on all canonical protocol types and deterministically emit `packages/shared-protocol/generated.ts`.
  - Replace hand-written duplicate RPC interfaces in `packages/extension` and `packages/webview-ui` with imports from `@t-nexus/shared-protocol`.
  - Enforce drift detection in `scripts/verify.sh` so any un-synced Rust protocol change fails CI immediately.
- **Non-Goals**:
  - Generating runtime JSON validators (Zod/JSON Schema).
  - Auto-generating UI-only view models (e.g. React `ChatMessage` / `ToolTrace` display state in `webview-ui`).

## 2. Protocol & Public Interfaces

- Workspace npm package: `packages/shared-protocol` (`@t-nexus/shared-protocol`), exporting `generated.ts`.
- Root npm script: `npm run codegen:protocol` (`TNEXUS_UPDATE_TS_PROTOCOL=1 cargo test -p tnexus-protocol generated_ts_is_in_sync -- --nocapture`).
- Numeric JSON compatibility: `u64` / `u128` fields (`IndexStats.elapsed_ms`, `CheckpointSummary.created_at_ms`) use `#[ts(type = "number")]` because JSON deserialization in JavaScript produces `number`.
- `serde_json::Value` fields in generic JSON-RPC envelopes (`RpcRequest`, `RpcResponse`, `RpcError`, `RpcNotification`) map to `unknown` via `#[ts(type = "unknown")]`.
- Also add canonical `CheckpointRestoreResult` (`{ checkpoint_id, restored_files }`) and `AcceptedRequestResult` (`{ accepted, request_id }`) in `core-protocol` so extension & daemon share typed response payloads.

## 3. Module Decomposition

- `Cargo.toml` & `crates/core-protocol/Cargo.toml`: Add `ts-rs` (MIT license).
- `crates/core-protocol/src/{rpc,chat,agent,index,inline}.rs`: Derive `TS` on all exported protocol types.
- `crates/core-protocol/src/ts_export.rs`: Deterministic single-file TypeScript emitter + `generated_ts_is_in_sync` test.
- `packages/shared-protocol/{package.json,generated.ts}`: Workspace package containing the auto-generated protocol types.
- `packages/extension/src/{config,extension,chatViewProvider,inlineEdit,inlineCompletion}.ts`: Import `LlmConfig`, `HealthStatus`, `IndexStats`, `InlineEditResult`, `InlineCompletionResult`, `CheckpointRestoreResult`, `RequestCancelParams`, `ChatSendParams`, `AgentRunParams`, etc. from `@t-nexus/shared-protocol`.
- `packages/webview-ui/src/hooks/{sessionEvents,useNexusSession}.ts`: Import `ChatChunkEvent`, `AgentEvent`, `AgentEventKind`, `IndexStats` from `@t-nexus/shared-protocol`.
- `scripts/verify.sh`: Add explicit protocol Rust -> TS sync check step.

## 4. Failure Modes, Cancellation & Security

- **Drift Prevention**: If a developer edits a Rust struct in `core-protocol` without running `npm run codegen:protocol`, `scripts/verify.sh` fails with an actionable error message pointing to `npm run codegen:protocol`.
- **Determinism**: Types are emitted in a fixed, explicit order with `\n` line endings so diffs are minimal and platform-independent.
- **License Hygiene**: `ts-rs` is MIT licensed and compliant with `deny.toml`.

## 5. Test Plan

1. `crates/core-protocol`: `generated_ts_is_in_sync` verifies `packages/shared-protocol/generated.ts` matches the freshly generated TypeScript declarations byte-for-byte.
2. TypeScript typecheck (`tsc --noEmit`) on both `@t-nexus/extension` and `@t-nexus/webview-ui` verifies all consumers compile cleanly against `@t-nexus/shared-protocol`.
3. Full gate check: `npm run fmt && npm run verify` passes with 0 errors and 0 warnings.
