# AGENTS.md — T-Nexus IDE Engineering Rules (Single Source of Truth)

This file governs **all human developers, autonomous agents, and AI IDEs** (Antigravity, Cursor, Claude Code, Codex, Copilot, etc.) working on **T-Nexus IDE**. Read this before making any code changes.

---

## 1. Core Architectural Invariants (DO NOT VIOLATE)

1. **Thin UI Shell + Thick Rust Core**:
   - **Rust (`crates/`)** owns all heavy logic: LLM streaming, codebase indexing, AST/chunking, Tantivy/vector search, Agent loop, Fast Apply, checkpoints, and command execution.
   - **Standalone Web IDE (`packages/web-ide/` + `crates/core-web`)** is the primary shell: browser UI plus a localhost host. It must never implement indexing, diffing, or agent loops in TypeScript.
   - **No VS Code / VSCodium dependency**: the standalone Web Workbench must run without any editor shell. **Never implement indexing, diffing, or agent loops in TypeScript.**
   - **Chat UI (`packages/webview-ui/`)** is pure presentation (React + Vite). It must never touch the filesystem or call LLM APIs directly.
2. **Strict Stdout Discipline in `core-daemon`**:
   - `stdout` is reserved **exclusively** for newline-delimited JSON-RPC 2.0 frames.
   - **NEVER** use `println!` or write logs to `stdout` in any Rust crate. All diagnostics must go through `tracing` (configured to write to `stderr`).
3. **Workspace Sandbox & Rollback Safety**:
   - Every file tool in `core-agent` MUST validate paths via `resolve_safe_path` (no absolute paths, no `..` traversal).
   - Every file write/edit performed by the Agent MUST create a shadow checkpoint via `tnexus-checkpoint` before mutating disk, and must **never** mutate `.git/`.
4. **Zero External Runtime Dependencies**:
   - Local indexing, search, and checkpoints must run embedded in-process (e.g. Tantivy, local files/SQLite). Never require users to run Docker, Postgres, or external vector DB servers.
5. **Crate Dependency Direction (DAG — No Cycles)**:
   ```text
   core-protocol (leaf: types only, no internal deps)
        ▲
   core-llm, core-index, core-edit, core-checkpoint, core-pty
        ▲
   core-agent (orchestrates the crates above)
        ▲
   core-daemon (binary entrypoint & JSON-RPC router)
   ```

---

## 2. Protocol & Contract Rules

- `crates/core-protocol/src/lib.rs` is the canonical schema for all JSON-RPC methods and notifications.
- Any change to RPC method names, request params, response fields, or notification payloads **MUST** be updated simultaneously in:
  1. `crates/core-protocol/src/lib.rs`
  2. `crates/core-daemon/src/main.rs`
  3. `packages/shared-protocol/generated.ts`
  4. `docs/PROTOCOL.md`

---

## 3. Software Design & Quality Hard Limits

To prevent monolithic "god files", ad-hoc AI coding, and architectural drift:

- **File & Function Size Limits (Mechanically Enforced)**:
  - Source files (`.rs`, `.ts`, `.tsx`): **WARN > 300 lines, FAIL > 400 lines** (`scripts/check-code-limits.mjs`).
  - Functions: target **≤ 80 lines**, nesting depth **≤ 4**, parameters **≤ 6** (group related params into structs/options).
- **Separation of Concerns**:
  - `main.rs` / entrypoints only wire dependencies and start loops — **never** embed business logic or prompts.
  - Pure algorithms (`core-edit`, `core-index/chunker`) stay pure and IO-free for fast unit testing.
  - Prompts live in dedicated `prompts.rs` / `prompts/` modules, never inline inside orchestration loops.
  - Shared configuration/helpers (e.g. `packages/web-ide/src/api.ts`) must not be duplicated across files.
- **No Silent Error Swallowing**:
  - Avoid `.unwrap()` / `.expect()` in production Rust paths (tests are fine); propagate errors with `anyhow::Result` + `.context(...)`.
  - Empty `catch {}` blocks are forbidden by ESLint (`no-empty`).
- **Concurrency & Resource Bounds**:
  - Offload CPU/disk-heavy synchronous work (Tantivy, file walks) via `tokio::task::spawn_blocking`.
  - All command outputs, search results, and buffers must enforce explicit upper bounds.
- **Spec-First for Non-Trivial Features**:
  - Before implementing features spanning 2+ crates/packages or new RPC methods, write a concise spec using `docs/specs/TEMPLATE.md`.
- **License Hygiene**:
  - Only add crates compatible with Apache-2.0 / MIT (`deny.toml`). GPL/AGPL dependencies are strictly forbidden.
- **TypeScript / React**:
  - Strict mode (`"strict": true`), no `any` (ESLint enforced).
  - Split React UI cleanly into `services/`, `hooks/`, and `components/`; style exclusively with the shared `--tnexus-*` / `--tnexus-ui-*` CSS variables.

---

## 3.1 UI & Motion (Design Engineering Rules)

All UI work in `packages/web-ide/` and `packages/webview-ui/` follows [emilkowalski/skills](https://github.com/emilkowalski/skills) (`emil-design-eng`, `review-animations`, `animate`). **UI craft is a first-class requirement, equal in priority to functionality** — never ship a feature by stacking raw inputs, verbose status paragraphs, and ad-hoc buttons together. When building or reviewing any component interaction, load the skill first and apply its review checklist. Non-negotiable rules:

- **Visual craft & progressive disclosure**: keep settings and toolbars restrained, scannable, and aligned. Prefer a unified segmented control over loose chip rows + bare inputs; hide custom numeric inputs until the user explicitly chooses "Custom"; keep status indicators compact (one scannable line with a subtle badge, never a multi-clause sentence).
- **No ugly native form controls**: NEVER use native `<select>` elements in `packages/web-ide/` or `packages/webview-ui/` (use custom `SelectMenu`, `PillSelect`, or `.tn-segment-bar` instead; enable search automatically when options > 10). NEVER expose browser-native `<input type="number">` spin arrows (use `type="text" inputMode="numeric"` or suppress `::-webkit-inner-spin-button` / `appearance: textfield`).
- **CJK / IME composition safety**: EVERY `onKeyDown` handler that reacts to `Enter` (submit, confirm, rename, search select, jump) MUST guard against active IME composition (`if (e.nativeEvent.isComposing || e.keyCode === 229) return;`) so pressing Enter to commit Chinese/Japanese/Korean candidates never triggers accidental submission.
- **Honest disabled states**: if a setting or control cannot take effect while a task is running (e.g. next-turn-only permissions), disable it during execution with a clear, friendly tooltip explaining why and when it becomes editable.
- **Motion budget by frequency**: keyboard-initiated actions (command palette, shortcuts, tab switching) get **no animation**. Hover/list states: minimal. Modals, drawers, toasts only: standard animation.
- **Easing**: always `var(--ease-out)` for entering/leaving, `var(--ease-in-out)` for on-screen movement, `var(--ease-drawer)` for drawers. **Never `ease-in`, never `linear` for UI** (constant-motion indicators excepted). Curves live in `packages/web-ide/src/tokens.css`.
- **Duration**: UI interactions **≤ 300ms** (buttons 100–160ms, popovers/tooltips 125–200ms). Only modals/drawers/sheets/toasts may exceed it (≤ 500ms).
- **Properties**: `transition: all` is forbidden — name the exact properties. Only animate `transform` / `opacity` (GPU-composited); never animate `width` / `height` / `padding` / `margin`.
- **Enter/exit**: never start from `scale(0)`; use `scale(0.95)` + `opacity: 0`. Exits are faster than entrances.
- **Press feedback**: every pressable element needs `:active { transform: scale(0.97) }` (0.95–0.98).
- **Popovers**: `transform-origin` must follow the trigger; modals stay centered.
- **Interruptibility**: use CSS transitions (not keyframes) for rapidly-triggered UI (toasts, toggles, tabs).
- **Hover on touch**: gate hover-only effects behind `@media (hover: hover) and (pointer: fine)`.
- **Accessibility**: respect `prefers-reduced-motion` — drop movement, keep opacity/color fades.
- **Review format**: UI review findings are reported as a single markdown table with `Before | After | Why` columns, one row per issue.

---

## 4. Mandatory Pre-Completion Verification

Before claiming a task is done or opening a PR, **every developer and agent MUST run**:

```bash
./scripts/verify.sh
```

If an environment prevents running the script (e.g. missing toolchain), explicitly report what was **not** verified.

---

## 5. Commit & Naming Conventions

- Project display name: **`T-Nexus IDE`**
- Technical identifiers: crate prefix `tnexus-*`, npm scope `@t-nexus/*`, local data folder `.t-nexus/`
- Commit format: [Conventional Commits](https://www.conventionalcommits.org/)
  - Examples: `feat(core-index): add tree-sitter rust grammar`, `fix(web-ide): handle daemon restart on crash`, `docs(protocol): document agent/run events`
