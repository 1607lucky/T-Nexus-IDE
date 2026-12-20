# Feature Spec: New Session with Project or Workspace Selection

- **Status**: Implemented
- **Owner**: Agent
- **Affected Crates / Packages**: `crates/core-web`, `packages/web-ide`, `packages/webview-ui`

## 1. Goal & Non-Goals

- **Goal**: When creating a new session in the Standalone Web IDE, allow the user to choose either an existing **Project** (folder) or an existing **Workspace** (`.code-workspace`). If none exists (or the user wants a new one), support creating a Project or Workspace directly on the page and automatically selecting it once created. Persist the chosen target on the session and switch the active workspace when creating or switching to that session.
- **Non-Goals**: Cloud workspaces, remote SSH targets, modifying the daemon JSON-RPC protocol.

## 2. Protocol & Public Interfaces

- Web host HTTP endpoints (`crates/core-web`):
  - `GET /api/targets` → `{ targets: WorkspaceTarget[], defaultParent: string }`
  - `POST /api/targets/create` `{ kind: "project" | "workspace", parent: string, name: string }` → `{ target: WorkspaceTarget, targets: WorkspaceTarget[] }`
  - `POST /api/targets/register` `{ path: string }` → `{ target: WorkspaceTarget, targets: WorkspaceTarget[] }`
- Existing `POST /api/workspace/open` and `POST /api/workspace/create` also record the opened/created target in `~/.t-nexus/web-targets.json`.
- Session metadata (`SavedSession`, `SessionSummary`, `OpenChatTab`) gains optional `target?: { kind: 'project' | 'workspace'; name: string; path: string }`.
- `ChatApp` accepts optional `onRequestNewSession?: () => void` and `onSessionTargetChange?: (target?: SessionTarget) => void` props so VS Code extension behavior remains unchanged while Web IDE intercepts new-session creation and syncs workspace switching.

## 3. Module Decomposition

- `crates/core-web/src/targets.rs`: target persistence (`web-targets.json`), `create_project`, `register_target`, `create_target`, and unit tests.
- `crates/core-web/src/sessions.rs`: optional `target` field on `SavedSession` and `SessionSummary`.
- `crates/core-web/src/http.rs`: wire `/api/targets`, `/api/targets/create`, `/api/targets/register`.
- `packages/web-ide/src/NewSessionModal.tsx`: modal UI for selecting Project vs Workspace, browsing disk, inline creation with auto-selection, and confirming session creation.
- `packages/web-ide/src/App.tsx` & `Welcome.tsx`: entrypoints to open `NewSessionModal` and sync active workspace with the selected session target.
- `packages/webview-ui`: optional `target` on tabs/sessions and `ui/newChat` payload support for `{ title?, target? }`.

## 4. Failure Modes & Security

- Reject empty names, `/`, `\`, `.`, `..` when creating projects or workspaces.
- Reject path traversal (`..`) in parent/target paths.
- Inline creation errors are displayed inside the modal without losing form state.

## 5. Test Plan

- Rust unit tests in `crates/core-web/src/targets.rs` for creating projects, creating workspaces, registering existing folders/`.code-workspace`, and listing targets.
- `./scripts/verify.sh` (all 9 gates: file limits, rustfmt, clippy, cargo test, protocol sync, TS typecheck, ESLint, builds, Prettier).
