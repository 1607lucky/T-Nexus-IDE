# Feature Spec: Close remaining Cursor UX gaps

- **Status**: Implemented
- **Owner**: Agent
- **Affected Crates / Packages**: `core-protocol`, `core-agent`, `core-pty`, `packages/extension`, `packages/webview-ui`, `docs/PROTOCOL.md`

## 1. Goal & Non-Goals

- **Goal**: Align the remaining local Cursor gaps the user listed: thinking timeline, command review, settings center, chat chrome, editor AI, and weak local stand-ins.
- **Non-Goals**: Cloud Agents, Slack/Teams/GitHub SaaS, SSO, cross-device sync, hosted billing.

## 2. Protocol & Public Interfaces

- `AgentRunParams.privacy_mode` (default `false`): when true, skip `web_search` / `web_fetch` / browser tools.
- `AgentEventKind::SubagentStatus { name, detail }` for live subagent progress.
- Existing `command_approval_required` still carries `write:` / `mcp:` prefixes; UI renders dedicated cards.

## 3. Module Decomposition

- Timeline rendering lives in `messageTimeline.ts` + `MessageBlocks.tsx`; tool summaries in `toolSummary.ts`. Questions, todos, and the editable plan sit on the same timeline.
- Settings stay split across markup/styles/script/panel.
- Headless CLI lives in `headlessCli.ts`; browser screenshot helper in `browserShot.ts`.
- Every `.rs` / `.ts` / `.tsx` file stays ≤ 400 lines.

## 4. Failure Modes, Cancellation & Security

- Privacy Mode blocks outbound fetch tools and returns a clear tool error.
- Image generation falls back to the local SVG placeholder if the provider has no image API.
- Windows sandbox sets proxy env to a closed local port as a best-effort network deny.
- Path sandbox, checkpoints, and stdout JSON-RPC rules stay unchanged.

## 5. Test Plan

- Protocol codegen stays in sync.
- `./scripts/verify.sh`
- Manual: thinking interleaves with tools; command card shows live output; settings auto-save and aligned rows.
