# Feature Spec: Align session Markdown and interaction checklist

- **Status**: Implemented
- **Owner**: Agent
- **Affected Crates / Packages**: `packages/webview-ui`, `docs/CURSOR_PARITY_GAPS.md`

## 1. Goal & Non-Goals

- **Goal**: Render assistant Markdown the way the current Grok Build / Cursor 3.34.14 conversation does: merged paragraphs, heading hierarchy, real lists, quotes, tables, and code cards. Provide a session interaction checklist and verify each visible item in the local preview.
- **Non-Goals**: Cloud Agents, hosted voice chat, Agents Window, a full CommonMark implementation, editor-grade syntax highlighting.

## 2. Protocol & Public Interfaces

- No new JSON-RPC methods.
- Webview presentation only. Code Copy / Apply / Run keep existing `editor/applyCode` and `terminal/runCode` messages.

## 3. Module Decomposition

- Session Markdown parsing moved to `docs/specs/028-gfm-markdown-renderer.md` (`react-markdown` + `remark-gfm`).
- `MarkdownBody.tsx`: transcript entry and code cards.
- `markdown.css`: conversation Markdown typography on the 15/24 transcript.
- Each source file stays ≤ 400 lines.

## 4. Failure Modes, Cancellation & Security

- Unclosed fences during streaming render as a code card.
- Unsafe `javascript:` links stay unclickable.
- File links still go through existing `editor/openFile`.
- Bare `http://` / `https://` autolinks must render once. Link labels are parsed without a second autolink pass, so history sessions that contain URLs cannot recurse until the webview freezes.
- Angle autolinks such as `<http://127.0.0.1:8000>` must open `http://127.0.0.1:8000`. Trailing `>`, quotes, and sentence punctuation stay outside the href.

## 5. Test Plan

- Preview a rich Markdown transcript and check headings, merged paragraphs, lists, tasks, quotes, tables, rules, code, and `file:line`.
- Walk `docs/CURSOR_PARITY_GAPS.md` chapter 29 item by item in the same preview.
- `./scripts/verify.sh`
