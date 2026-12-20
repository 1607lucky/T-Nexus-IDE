# Feature Spec: Close remaining local stand-ins

- **Status**: Implemented
- **Owner**: Agent
- **Affected Crates / Packages**: `core-daemon`, `core-pty`, `packages/extension`, `packages/webview-ui`, `docs/PROTOCOL.md`, `docs/ARCHITECTURE.md`

## 1. Goal & Non-Goals

- **Goal**: Close the last current-code local gaps that were still stand-ins: selection-adjacent Cmd+K, in-editor red/green review, Tab diff without hover, terminal Cmd+K in the terminal area, hunk deleted-line red, richer subagent/Debug UI, prompt-aware Auto, stronger Memories, CLI TUI/ACP, silent update, Windows sandbox env, daemon keep-alive after window close, Canvas edit, structured Find Issues / Security Review.
- **Non-Goals**: Cloud Agents, Slack/Teams/GitHub SaaS, SSO/SCIM, cross-device sync, hosted billing, Team Rules, enterprise forced policy. Privacy Mode still allows the user’s own BYOK model endpoint, matching Cursor.

## 2. Protocol & Public Interfaces

- JSON-RPC methods stay unchanged.
- Default transport remains NDJSON over daemon stdin/stdout for tests and CLI.
- When `TNEXUS_RPC_TCP=1`, the daemon binds `127.0.0.1:0`, writes the port to `TNEXUS_RPC_PORT_FILE` (default `~/.t-nexus/daemon.port`), and speaks the same NDJSON frames on that TCP socket so the IDE can reconnect after a window reload.
- Logs stay on stderr. TCP mode does not write RPC frames to stdout.

## 3. Module Decomposition

- Daemon TCP loop in `crates/core-daemon/src/transport.rs`.
- Extension socket client in `packages/extension/src/daemonSocket.ts`.
- Cmd+K comment overlay in `inlinePrompt.ts`; in-place decorations in `inlinePreview.ts`.
- Terminal Cmd+K input panel in `terminalPrompt.ts`.
- Review findings panel in `reviewPanel.ts`; Canvas in `canvasPanel.ts`.
- Every `.rs` / `.ts` / `.tsx` file stays ≤ 400 lines.

## 4. Failure Modes, Cancellation & Security

- TCP binds localhost only. Port file is rewritten on daemon start.
- If the IDE window closes during an Agent turn, the TCP daemon keeps running; host terminal/browser calls time out and fall back to PTY / `web_fetch`.
- Cmd+K reject restores original text. Subagent writes still use path sandbox + checkpoints.
- Silent update downloads to a temp file and asks before replacing the app.

## 5. Test Plan

- Existing daemon stdio e2e stays green.
- TCP health check against a spawned daemon.
- `./scripts/verify.sh`
- Manual: Cmd+K overlay at selection; red/green in editor; Tab shows diff without hover; close/reopen IDE during a long Agent turn.
