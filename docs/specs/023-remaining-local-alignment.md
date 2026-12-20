# Feature Spec: Align remaining local Cursor gaps

- **Status**: Implemented
- **Owner**: Agent
- **Affected Crates / Packages**: `core-agent`, `core-pty`, `core-daemon`, `packages/extension`, `packages/webview-ui`, `docs/CURSOR_PARITY_GAPS.md`

## 1. Goal & Non-Goals

- **Goal**: Close every remaining local gap listed after the last current-code audit: chat chrome, Plan duplicate, tool cards, Debug structured UI, settings model/MCP/rules, in-place Cmd+K, terminal Cmd+K, Tab hover, hunk red/green, Agents tab switch, subagent process, browser/image/Auto/Memories/CLI, daemon recover, Cmd+E, Welcome wizard, background resume, local Projects/`/goal`/Automations/Canvas, Find Issues vs Security Review.
- **Non-Goals**: Cloud Agents, Slack/Teams/GitHub SaaS, SSO/SCIM, cross-device sync, hosted billing, Team Rules, enterprise forced policy.

## 2. Protocol & Public Interfaces

- No new JSON-RPC methods. MCP per-tool disable lives in `mcp.json` `disabledTools`. Rules disable uses frontmatter `enabled: false`.
- Existing `checkpoint/list`, `agent/run`, `memory/extract`, and host `agent/event` stay canonical.
- Webview messages added only as UI bridge: `editor/readImage`, `ui/selectTab`, `ui/daemonRestarted`, `ui/generatedImage`.

## 3. Module Decomposition

- Chat timeline stays in `messageTimeline.ts` / `MessageBlocks.tsx`; Debug card in `DebugCard.tsx`.
- Cmd+K preview decorations live in `inlinePreview.ts`; terminal prompt uses InputBox in `terminalPrompt.ts`.
- Browser CDP helper in `browserCdp.ts`; local product surfaces in `localProduct.ts`.
- Settings MCP/rules save helpers split out of `settingsPanel.ts` if needed. Every `.rs` / `.ts` / `.tsx` file stays ≤ 400 lines.

## 4. Failure Modes, Cancellation & Security

- Daemon crash restarts the child and marks the in-flight request interrupted with Retry.
- Privacy Mode still blocks web/browser/remote embeddings; BYOK model calls still go to the configured provider.
- Cmd+K reject restores original text. Subagent writes still go through path sandbox + checkpoints.
- Automations run only while the IDE window is open.

## 5. Test Plan

- Rules skip `enabled: false`. MCP skip `disabledTools`.
- `./scripts/verify.sh`
- Manual: Plan shows one card; ReviewBar owns checkpoints; Cmd+K stays in-editor; Agents window switches tab.
