# Feature Spec: Rebuild session UI to the current Grok Build surface

- **Status**: Implemented
- **Owner**: Agent
- **Affected Crates / Packages**: `packages/webview-ui`, `docs/CURSOR_PARITY_GAPS.md`

## 1. Goal & Non-Goals

- **Goal**: Rebuild the chat pane to the product currently in use. Local Cursor 3.34.14 transcript tokens are **15px / 24px**, user messages use **8px 12px** padding and **12px** radius, composer shows model + `Local` + context percent. Current docs (2026-12-09) render a left transcript: user text, `Thought 2s`, `Read path`, `Editing path`, follow-up placeholder `Send follow-up`.
- **Non-Goals**: Cloud Agents, Agents Window project sidebar, hosted voice chat, Bugbot SaaS.

## 2. Protocol & Public Interfaces

- No new JSON-RPC methods.
- Webview presentation only.

## 3. Module Decomposition

- `session.css` owns the transcript, composer, review tray, and tool-row look.
- Message, thinking, tool, composer, and review components stay ≤ 400 lines.

## 4. Failure Modes, Cancellation & Security

- Stop / review / file-open keep existing extension messages.
- No new filesystem access from the webview.

## 5. Test Plan

- Browser preview of empty chat and a restored transcript.
- `./scripts/verify.sh`
