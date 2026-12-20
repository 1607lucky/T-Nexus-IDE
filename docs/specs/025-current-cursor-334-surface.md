# Feature Spec: Align the local surface with current Cursor 3.34

- **Status**: Implemented
- **Owner**: Agent
- **Affected Crates / Packages**: `core-agent`, `packages/extension`, `packages/webview-ui`, `docs/CURSOR_PARITY_GAPS.md`, `docs/PROTOCOL.md`

## 1. Goal & Non-Goals

- **Goal**: Retarget local IDE shortcuts and chat UX to the product currently installed on this machine: Cursor **3.34.14**. Evidence: workbench command `cursor.cmdK.redirectToChat` titled **Add Selection to Agent**, bound to `Cmd+K` / `Cmd+Shift+K`; official docs updated 2026-11-23 list `Cmd+K` as toggle sidepanel / add selection to new chat.
- **Non-Goals**: Cloud Agents, Slack/Teams, SSO, hosted voice chat, Bugbot SaaS, Computer Use of arbitrary desktop apps, team marketplace.

## 2. Protocol & Public Interfaces

- No new JSON-RPC methods.
- `edit/inline` remains available from the command palette; it is no longer the default `Cmd+K` binding.
- Existing webview messages gain `ui/openModeMenu`, `ui/prevTab`, `ui/nextTab`, `ui/closeTab`, `ui/cancel`, `ui/pasteContext`.

## 3. Module Decomposition

- New `packages/extension/src/chatKeys.ts` owns current chat/selection commands.
- `slashCommands.ts` also lists discovered skills.
- Composer keyboard and paste helpers stay out of oversized files. Every `.rs` / `.ts` / `.tsx` file stays ≤ 400 lines.

## 4. Failure Modes, Cancellation & Security

- `Cmd+Shift+Backspace` cancels the active request and clears busy.
- Selection attach uses the same workspace-relative snippet path as Add to Chat.
- Skill files are read from known skill roots only; path traversal is rejected.

## 5. Test Plan

- `collect_skills` finds nested `category/name/SKILL.md`.
- `./scripts/verify.sh`
- Manual: select code, `Cmd+K` opens chat with the snippet; `Cmd+Shift+L` adds to the current chat; busy `Enter` queues, second `Enter` or `Cmd+Enter` steers.
