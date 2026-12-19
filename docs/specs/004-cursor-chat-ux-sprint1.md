# Feature Spec: Cursor Chat UX Sprint 1 (Context Chips, `@Files`, Markdown/Apply, Sessions)

- **Status**: Implemented
- **Owner**: Antigravity
- **Affected Crates / Packages**: `packages/extension`, `packages/webview-ui`, `docs/ROADMAP_CURSOR_PARITY.md`

## 1. Goal & Non-Goals

- **Goal**:
  - Support `Cmd+L` / `Cmd+Shift+L` capturing the active editor selection as removable context chips in the Composer.
  - Support `@` workspace file mention autocomplete in the Composer, attaching file contents cleanly to the prompt.
  - Render assistant responses as structured Markdown with fenced code blocks featuring **Copy** and **Apply** buttons.
  - Persist multiple chat sessions per workspace (`+ New` and `History` switcher with delete).
- **Non-Goals**:
  - `@Web`, `@Docs`, or Tree-sitter `@Symbols` (scheduled for later sprints).
  - Changing the Rust JSON-RPC wire protocol (attached snippets and `@file` contents are formatted cleanly into the user message context before calling `chat/send` or `agent/run`).

## 2. Protocol & Public Interfaces

### Webview <-> Extension Messages

- Extension -> Webview:
  - `context/addSnippet`: `{ id, filePath, languageId, startLine, endLine, content }`
  - `context/filesResult`: `{ query, files: string[] }`
  - `sessions/listResult`: `{ sessions: SavedSessionSummary[] }`
  - `sessions/loaded`: `{ session: SavedSession }`
- Webview -> Extension:
  - `context/listFiles`: `{ query: string }`
  - `editor/applyCode`: `{ code: string, language?: string }`
  - `sessions/save`: `{ session: SavedSession }`
  - `sessions/list`: `{}`
  - `sessions/load`: `{ sessionId: string }`
  - `sessions/delete`: `{ sessionId: string }`

## 3. Module Decomposition

Every file stays under 300 lines and every function stays under 80 lines:

- `packages/extension/src/sessionStore.ts`: Thin wrapper over `vscode.Memento` (`workspaceState`) for saving/listing/loading/deleting sessions (capped at 30 sessions).
- `packages/extension/src/contextBridge.ts`: Captures active editor selection, searches workspace files via `vscode.workspace.findFiles`, reads attached `@file` contents (bounded to 16,000 chars per file), and applies code blocks to the active editor.
- `packages/extension/src/chatViewProvider.ts`: Wires `SessionStore` and `contextBridge` into webview message handling.
- `packages/webview-ui/src/components/MarkdownBody.tsx`: Zero-dependency Markdown + fenced code block renderer with Copy & Apply actions.
- `packages/webview-ui/src/components/SessionDrawer.tsx`: History drawer for switching/deleting saved sessions.
- `packages/webview-ui/src/components/ContextChips.tsx`: Removable chip strip for attached code snippets and `@file` references.
- `packages/webview-ui/src/components/{Header,Composer,MessageItem}.tsx` & `hooks/useNexusSession.ts`: Wire new UI controls cleanly.

## 4. Failure Modes, Cancellation & Security

- **Resource Bounds**: File reads for `@file` context are capped at 16,000 characters; workspace file search returns at most 12 matches and ignores `node_modules`, `target`, `.git`, `dist`. Session history is capped at 30 sessions.
- **No Silent Errors**: Failed editor applies or file reads surface clear VS Code warning/error notifications.

## 5. Test Plan

1. Full 9-gate check: `npm run fmt && npm run verify` (0 errors, 0 warnings, including strict TS, ESLint `max-lines`/`complexity`, Vite + esbuild builds, and Prettier).
2. Hot-update and manual smoke test in standalone `T-Nexus IDE.app`.
