# Feature Spec: T-Nexus AI Web Product UI (Phases 1–3)

- **Status**: Implemented
- **Owner**: Agent
- **Affected Crates / Packages**: `crates/core-web`, `packages/webview-ui`, `packages/web-ide`

## 1. Goal & Non-Goals

- **Goal**: Elevate the Standalone Web app from a basic prototype to a cohesive desktop-grade AI Agent workbench (Phase 1: 3-zone layout, dark/light design system, project/workspace-grouped session sidebar, context header, empty stage, upgraded new-session modal; Phase 2: tabbed Settings Center with provider presets, connection testing, Rules & MCP toggles, and collapsible right Inspector drawer for checkpoints/todos/index; Phase 3: `⌘K` Command Palette, global Toast system, keyboard shortcuts, and visual polish).
- **Non-Goals**: In-browser code editor or file tree (code viewing/editing is delegated to local Cursor/VS Code), cloud auth, or modifying the daemon JSON-RPC protocol.

## 2. Public Interfaces

- New `crates/core-web` HTTP endpoints:
  - `POST /api/editor/open-workspace` `{ path?: string }` → launches configured external editor (`cursor` / `code` / `open`) on the active or specified path.
  - `POST /api/settings/test` `{ base_url, api_key, model, proxy_url? }` → probes the configured LLM endpoint and returns `{ ok, latencyMs, message }`.
  - `GET /api/rules` / `POST /api/rules/toggle` `{ name, enabled }` → lists and toggles `~/.t-nexus/rules/*`.
  - `GET /api/mcp` / `POST /api/mcp/toggle` `{ name, enabled }` → lists and toggles servers in `~/.t-nexus/mcp.json`.
- `WebSettings` gains `theme: "dark" | "light" | "system"`.
- `ChatApp` (`packages/webview-ui`) accepts optional `hideHeader?: boolean` and `onStateSnapshot?: (snapshot: ChatStateSnapshot) => void` props (backward-compatible with VS Code extension).

## 3. Module Decomposition

- `crates/core-web/src/extras.rs`: Rules & MCP file helpers, external editor launcher, and LLM connection probe.
- `packages/web-ide/src/`:
  - `tokens.css`, `product.css`: dark/light design tokens and layout styles.
  - `Icons.tsx`: unified linear SVG icon set.
  - `Toast.tsx`: toast notification provider/renderer.
  - `Sidebar.tsx`: collapsible project/workspace-grouped session navigation.
  - `ContextHeader.tsx`: session title, target pill, open-in-editor, actions, inspector toggle.
  - `EmptyStage.tsx`: refined onboarding & quick-prompt empty state.
  - `NewSessionModal.tsx` + `TargetSections.tsx`: upgraded project/workspace selector & inline creator.
  - `SettingsModal.tsx` + `SettingsTabs.tsx`: tabbed Settings Center (Models & API, General, Rules & MCP).
  - `InspectorDrawer.tsx`: right drawer for AI file changes/checkpoints, todos, and index status.
  - `CommandPalette.tsx`: `⌘K` quick switcher & actions.

## 4. Verification

- Unit tests in `crates/core-web/src/extras.rs` and `targets.rs`.
- Full `./scripts/verify.sh` (all 9 gates) + live server smoke checks.
