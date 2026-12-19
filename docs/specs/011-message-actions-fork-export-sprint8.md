# Spec 011: Message Edit/Resend, Retry, Session Fork & Markdown Export (Sprint 8)

## Goal

Close Cursor-parity item **1.5** from `docs/ROADMAP_CURSOR_PARITY.md`:
1. **Edit & Resend User Message**:
   - Every user message displays an **Edit** action button (when not busy).
   - Clicking **Edit** opens an inline textarea pre-filled with the message's content, with **Save & Send** / **Cancel**.
   - Submitting truncates all subsequent messages after that turn and re-runs the edited prompt cleanly in the current mode (`agent` / `plan` / `chat`).
2. **Retry Assistant Turn**:
   - Every completed assistant message displays a **Retry** action button (when not busy).
   - Clicking **Retry** truncates from that assistant message onward and re-dispatches the preceding user turn.
3. **Fork Session from Any Message**:
   - Every message displays a **Fork** button (when not busy).
   - Clicking **Fork** creates a new `sessionId` containing the conversation history up to and including that message, preserving the original session in `SessionStore` history.
4. **Export Session as Markdown**:
   - Add an **Export** button in the Webview `Header` (visible when `messages.length > 0`).
   - Clicking **Export** formats the current conversation into clean Markdown and copies it to the clipboard (with brief `Copied!` visual feedback).

## Constraints

- Pure presentation/session-state logic in `packages/webview-ui/` — zero filesystem or LLM calls from Webview.
- All files remain <= 300 lines (hard limit 400); all functions <= 80 lines; style exclusively with `--vscode-*` CSS variables.
- All 9 quality gates in `scripts/verify.sh` pass with 0 errors, 0 warnings.
