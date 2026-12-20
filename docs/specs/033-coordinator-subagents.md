# Feature Spec: Intrinsic Coordinator & Parallel Subagents

- **Status**: Implemented
- **Owner**: Agent
- **Affected Crates / Packages**: `core-protocol`, `core-agent`, `core-web`, `packages/extension`, `packages/webview-ui`, `packages/web-ide`, `docs`

## 1. Goal & Non-Goals

- **Goal**: Align T-Nexus conversations with Grok Build/Cursor's intrinsic orchestration pattern:
  1. Keep coordination **intrinsic to Agent mode** (no selectable Composer mode): the default Agent prompt acts as coordinator, plans with `todo_write`, and delegates independent work to subagents.
  2. Allow multiple `delegate_subagent` calls in one assistant step to run **in parallel** with a bounded concurrency cap (4), each with a unique display name and live `subagent_status` progress.
  3. Keep coordinator workers' `SubagentStatus` blocks separate in the transcript even when updates interleave.
- **Non-Goals**: Cloud/remote workers, Slack/PR subscriptions, shared multi-user Project sync, new JSON-RPC methods, or adding a selectable Composer mode.

## 2. Protocol & Public Interfaces

- No protocol mode flag: coordination is part of the built-in Agent system prompt and the existing `delegate_subagent` tool surface.
- `delegate_subagent` tool args gain optional `name` (short worker label) alongside `task` and `kind`.
- `AgentEventKind::SubagentStatus { name, detail }` unchanged; `name` now carries a unique label per worker so parallel workers do not merge into one block.

## 3. Module Decomposition

- `crates/core-agent/src/prompts.rs`: fold coordinator/orchestration guidance into `AGENT_SYSTEM_PROMPT` (intrinsic, not a Composer mode).
- `crates/core-agent/src/tools/subagent.rs`: unique worker label from `name`/task, richer subagent prompt, `multi_edit` for edit workers.
- `crates/core-agent/src/subagent_pool.rs`: detect multi-`delegate_subagent` batches, run up to 4 concurrently via `futures-util::FuturesUnordered` + mpsc status forwarding, bounded output handled by subagent loop.
- `crates/core-agent/src/tool_loop.rs`: dispatch parallel delegate batches before serial loop; move `skip_remaining_tools` to `tool_support.rs` to keep ≤400 lines.
- `crates/core-agent/Cargo.toml`: reuse workspace `futures-util` (MIT/Apache-2.0).
- UI: no new selectable mode; existing Agent-mode composer, i18n, and new-session modal stay unchanged.
- `packages/webview-ui/src/hooks/messageTimeline.ts`: match existing subagent block by unique name instead of only the last block.

## 4. Failure Modes, Cancellation & Security

- Subagent calls inherit cancellation token; each worker's tool output is bounded by its existing 32KB read cap/16KB command cap.
- Worker args are parsed through shared JSON5 parser; parse errors return `Tool error:` without panicking.
- Coordinator prompt forbids assigning concurrent edit workers to the same file and keeps approval/checkpoint rules intact.
- No new external runtime services; `futures-util` is already in workspace dependencies (MIT/Apache-2.0).

## 5. Test Plan

- Rust: `can_run_parallel_delegates` truth table; e2e with mock LLM verifying two `delegate_subagent` calls in one batch both execute and return results; protocol TS sync.
- Vitest: interleaved `subagent_status` events for different names produce separate blocks and update the matching block; existing timeline tests pass.
- Incremental `cargo test -p tnexus-agent -p tnexus-protocol -p tnexus-web`, `cargo clippy` on touched crates, webview vitest + typecheck + builds.
