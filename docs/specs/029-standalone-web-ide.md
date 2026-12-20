# Feature Spec: Standalone web T-Nexus IDE

- **Status**: Implemented
- **Owner**: Agent
- **Affected Crates / Packages**: `crates/core-web`, `packages/web-ide`, `packages/webview-ui`, `docs/ARCHITECTURE.md`, `AGENTS.md`

## 1. Goal & Non-Goals

- **Goal**: Run T-Nexus IDE as a local web app with no VS Code runtime. Keep the existing Cursor-aligned chat/agent surface. Support Open File, Open Workspace, and Create Workspace. Created workspaces are ordinary folders plus a `.code-workspace` file so VS Code, Cursor, and other VS Code-based apps can open them.
- **Non-Goals**: Cloud hosting, deleting the in-tree VS Code extension in this slice, Marketplace extensions, remote SSH, full Monaco language services.

## 2. Protocol & Public Interfaces

- Daemon JSON-RPC stays unchanged. The web host talks to `tnexus-daemon` over localhost TCP (`TNEXUS_RPC_TCP=1`).
- Browser talks to the web host on `127.0.0.1`:
  - `GET /api/workspace` current workspace
  - `POST /api/workspace/open` `{ path }` folder or `.code-workspace`
  - `POST /api/workspace/create` `{ parent, name }`
  - `POST /api/workspace/close` clears the open workspace
  - `POST /api/file/open` `{ path }`
  - `GET /api/fs/browse?path=` directory listing for the picker; empty path resolves to Home
  - `GET /api/fs/list?path=` workspace tree
  - `GET /api/fs/read?path=` / `PUT /api/fs/write`
  - `WS /api/host` same `{ type, payload }` chat messages as the old webview bridge
- Chat UI keeps `postToExtension`; the web host replaces `acquireVsCodeApi`.

## 3. Module Decomposition

- `crates/core-web`: localhost HTTP/WS host, workspace IO, session files, daemon TCP client.
- `packages/web-ide`: welcome screen, picker, explorer, editor, embedded chat.
- `packages/webview-ui/src/services/vscode.ts`: VS Code API or web host transport.
- Each source file stays ≤ 400 lines.

## 4. Failure Modes, Cancellation & Security

- Bind HTTP to loopback only.
- After a workspace is open, file read/write stay inside workspace roots and never touch `.git/`.
- Create Workspace rejects empty names and `..`.
- Missing daemon returns a host error to the chat UI.

## 5. Test Plan

- Create a workspace, confirm `{name}.code-workspace` parses with `folders[].path`.
- Open that file and a source file through the HTTP API.
- Browser: welcome actions, create/open workspace (folder or `.code-workspace`), open file, chat panel visible.
- `./scripts/verify.sh`
