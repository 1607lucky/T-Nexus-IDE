# Feature Spec: Full local Cursor parity pass

- **Status**: Implemented (pending user verification)
- **Owner**: Agent
- **Affected Crates / Packages**: `core-protocol`, `core-llm`, `core-index`, `core-agent`, `core-pty`, `core-daemon`, `packages/extension`, `packages/webview-ui`, `docs/PROTOCOL.md`, `docs/CURSOR_PARITY_GAPS.md`

## 1. Goal & Non-Goals

- **Goal**: Implement every locally feasible gap in `docs/CURSOR_PARITY_GAPS.md` so the product can be verified against Cursor’s local IDE/Agent paths.
- **Non-Goals**: Cursor-hosted Cloud VMs, Slack/Teams/GitHub SaaS bots, SSO/SCIM, and Cursor billing. Those IDs get local stand-ins (worktree agents, local HTTP trigger, CLI agent) and stay listed until a real hosted backend exists.

## 2. Protocol & Public Interfaces

New / extended RPC:

- `agent/run`: `ask_only`, `manual_mode`, `custom_prompt`, `pinned_skill`, `max_steps` default 80
- `agent/steer`: inject a follow-up at the next tool boundary
- `agent/answer`: resolve `question_required`
- `chat/compact`: LLM summarization
- `edit/apply`: Fast Apply a snippet into a target file
- `llm/probe`: connectivity test

New events: `tool_call_id` on tool events, `tool_output_delta`, `question_required`, `todo_updated`, `plan_ready`, `usage`, `step_limit`

`ChatChunkEvent.sources`: optional retrieved `file:start-end` list on the final Chat chunk.

Follow-up remaining gaps are specified in `docs/specs/020-remaining-local-parity.md`.

`LlmConfig`: `temperature`, `max_tokens`, `max_mode`, `reasoning_effort`

`ChatMessage` history from UI must include `tool_calls` / `tool` results.

## 3. Module Decomposition

Keep every source file ≤ 400 lines. New logic goes into dedicated modules (`tools/extra.rs`, `skills.rs`, `hooks.rs`, `steer.rs`, `jobs.rs`, UI splits).

## 4. Failure Modes, Cancellation & Security

- Path tools still go through `resolve_safe_path`; writes still checkpoint; never mutate `.git/`
- Steer / questions / approvals honor `request/cancel`
- Hooks cannot bypass sandbox; command hooks have timeouts
- `.cursorignore` and `.cursorindexingignore` join `.t-nexusignore`

## 5. Test Plan

- Protocol codegen sync
- Unit tests for glob, regex grep, rules frontmatter, skills discovery, ignore files
- Existing agent e2e still passes with defaulted new params
