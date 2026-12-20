# Feature Spec: Grok Build Harness Alignment

- **Status**: Implemented
- **Owner**: Agent
- **Affected Crates / Packages**: `core-agent`, `core-web`, `packages/webview-ui`, `docs`

## 1. Goal & Non-Goals

- **Goal**: Align the T-Nexus Agent harness with Grok Build's proven behavior so a small task no longer degenerates into minutes of re-reading and looping:
  1. Tool results are paired with the exact `tool_call_id` (including parallel read-only batches) before history is re-serialized to the model.
  2. Context management keeps recent complete turns verbatim and prefers LLM summary compaction before any destructive local pruning.
  3. Read-only exploration loops are detected and surfaced to the model; empty results explicitly tell it not to repeat the same call.
  4. Interrupted runs from a restarted web host no longer remain `streaming: true` forever in saved sessions.
  5. System prompt guidance matches Grok Build: dedicated file/search tools over shell `sed/cat/grep`, no repeated identical calls.
- **Non-Goals**: Changing the JSON-RPC protocol or method names, adding new LLM providers, rewriting the UI layout, or changing security/approval semantics.

## 2. Protocol & Public Interfaces

- No JSON-RPC method/field changes. Existing `tool_call` / `tool_result` / `tool_output_delta` events (already containing `tool_call_id`) are now matched by ID in `packages/webview-ui`.
- New internal Rust module `crates/core-agent/src/loop_guard.rs` (not exported over RPC).
- `run_tool_calls` and `run_readonly_parallel` accept a mutable `ToolLoopGuard`; tool result text may include `[Hint]` lines.
- `context_budget` keeps its public entry points `prepare_budgeted_history` / `prune_history_for_budget`, adding pure helpers for tests.

## 3. Module Decomposition

- `packages/webview-ui/src/hooks/messageTimeline.ts`: match tool output/delta by `toolCallId` (fallback to first pending tool).
- `packages/webview-ui/src/hooks/sessionActions.ts`: serialize only completed tool traces so legacy corrupted sessions do not replay empty tool results.
- `packages/webview-ui/src/hooks/messageTimeline.test.ts`: vitest regression tests (MIT-licensed test runner).
- `crates/core-agent/src/context_budget.rs`: turn-aware recent window, summary-first compaction, bounded head+tail fallback.
- `crates/core-agent/src/loop_guard.rs`: repeated read-only call detection + hints, dead-loop step breaker.
- `crates/core-agent/src/tool_support.rs`: moved JSON5 arg parsing, failure counting, network-tool predicate.
- `crates/core-agent/src/tool_loop.rs`, `tool_parallel.rs`, `runner.rs`: wire loop guard and shared arg parsing; keep files under 400 lines.
- `crates/core-agent/src/prompts.rs`: tool-calling guidance aligned with Grok Build.
- `crates/core-web/src/sessions.rs`: sanitize interrupted `streaming` messages in both `web-tabs.json` and `web-sessions.json`, and on session load.
- Tests: `crates/core-agent/tests/runner_cancel.rs` (moved), unit tests in `context_budget.rs` / `loop_guard.rs`, `core-web` session sanitize tests, vitest for timeline.

## 4. Failure Modes, Cancellation & Security

- All error paths propagate `anyhow::Result` or append explicit `[Hint]`/`Tool error:` text; no silent `catch {}`.
- Compaction never drops the system prompt or splits an assistant `tool_calls` message from its `tool` results.
- Loop guard only aborts repeated identical all-read-only steps; write/shell tools reset the guard so verify-run loops remain legal.
- Session sanitize only flips `streaming` to `false` and marks pending approvals rejected; no file/shell changes.
- Bounds: summary input capped (`SUMMARY_TOTAL_MAX_CHARS`), old/recent tool output caps explicit, tool counts unchanged.

## 5. Test Plan

- Vitest: out-of-order parallel `tool_result` events match their own tool call; `tool_output_delta` appends to matching call; missing `tool_call_id` falls back safely.
- Rust unit: recent turn window preserves latest complete assistant+tool batch; tool outputs below budget are untouched; old tool outputs get head+tail compacted only over budget; loop guard detects repeated read calls and resets on mutation.
- `core-web` unit: stale `web-tabs.json` and `web-sessions.json` streaming flags are reset at startup and on load.
- Full `./scripts/verify.sh` (9 gates) with zero warnings/errors.
