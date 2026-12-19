# Feature Spec: Rules Loader, Model Switcher, `@git` Context & AI Commit Message (Sprint 3)

- **Status**: Implemented
- **Owner**: Antigravity
- **Affected Crates / Packages**: `core-agent`, `packages/extension`, `packages/webview-ui`, `scripts/`

## 1. Goal & Non-Goals

- **Goal**:
  - Automatically load workspace engineering rules (`AGENTS.md`, `CLAUDE.md`, `.t-nexus/rules/*.md`, `.cursor/rules/*.mdc`) in `core-agent` and inject them into `AgentRunner`'s system prompt (bounded to 12,000 chars).
  - Add a Cursor-style **Model Switcher** dropdown in the Composer bar backed by `tnexus.llm.models` + `tnexus.llm.model`.
  - Support `@git` in the Composer `@` menu to inject `git status --short` + `git diff` (bounded to 12,000 chars).
  - Add a `✨` button in the VS Code Source Control (`scm/title`) panel to generate Conventional Commit messages from staged/unstaged diffs.
  - Persist the `auxiliarybar` `viewsExtensionPoint.ts` patch into `scripts/patch-vscode-auxiliarybar.mjs` + `scripts/setup-vscode-fork.sh`.
- **Non-Goals**:
  - Full glob-conditional frontmatter evaluation for `.mdc` rules (all rules in `.t-nexus/rules/` and `.cursor/rules/` are loaded in deterministic order with size bounds).
  - Native Anthropic/Gemini wire adapters (planned for Sprint 4).

## 2. Protocol & Public Interfaces

- `crates/core-agent/src/rules.rs`:
  - `load_workspace_rules(workspace_root: &Path) -> String`
- Extension settings (`packages/extension/package.json`):
  - `tnexus.llm.models`: `string[]` (default presets for quick switching)
  - Command `t-nexus.generateCommitMessage` bound to `scm/title`
- Webview <-> Extension messages:
  - Extension -> Webview: `config/models` `{ activeModel: string, models: string[] }`
  - Webview -> Extension: `config/setModel` `{ model: string }`, `config/getModels` `{}`

## 3. Module Decomposition

Every file stays under 300 lines and every function stays under 80 lines:

- `crates/core-agent/src/rules.rs`: Rules discovery, deterministic sorting, UTF-8 safe truncation, and unit tests.
- `crates/core-agent/src/runner.rs`: Append loaded workspace rules into `build_initial_history`.
- `packages/extension/src/gitBridge.ts`: `collectGitContext()` and `generateCommitMessage(daemon)`.
- `packages/extension/src/{config,contextBridge,chatViewProvider,extension}.ts`: Wire `@git`, model presets, and SCM command.
- `packages/webview-ui/src/components/Composer.tsx`, `hooks/useNexusSession.ts`, `App.tsx`: Model switcher dropdown + `@git` chip support.
- `scripts/patch-vscode-auxiliarybar.mjs` & `scripts/setup-vscode-fork.sh`: Reproducible `auxiliarybar` patch for standalone fork builds.

## 4. Failure Modes, Cancellation & Security

- **Bounds**: Rules capped at 12,000 bytes (UTF-8 boundary safe); git diff capped at 12,000 chars with a 5s timeout (`execFile('git', ...)` — no shell interpolation).
- **No Silent Errors**: Failed git commands or missing staged changes show clear VS Code warnings.

## 5. Test Plan

1. `core-agent`: Unit tests in `rules.rs` verifying loading of `AGENTS.md`, `.t-nexus/rules/*.md`, `.cursor/rules/*.mdc`, and truncation bounds.
2. Full 9-gate check: `npm run fmt && npm run verify` (0 errors, 0 warnings).
