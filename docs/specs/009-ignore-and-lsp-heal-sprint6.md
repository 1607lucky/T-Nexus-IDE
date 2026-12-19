# Spec 009: Workspace `.t-nexusignore`, Sensitive File Protection & LSP Diagnostics Auto-Heal (Sprint 6)

## Goal

Close Cursor-parity items **5.4** and **5.6** from `docs/ROADMAP_CURSOR_PARITY.md`:
1. **Workspace `.t-nexusignore` & Sensitive File Protection (5.6)**:
   - Respect `.t-nexusignore` in both `core-index` (Tantivy indexing) and `core-agent` (`resolve_safe_path` for `read_file`, `edit_file`, `write_file`).
   - Built-in protection blocking `.git/`, `.env` / `.env.*` (allowing `.env.example` / `.env.sample` / `.env.template`), `*.pem`, `*.key`, `*.p12`, `*.pfx`, `id_rsa`, `id_ed25519`, `credentials.json`, `.npmrc`, `.netrc`.
2. **LSP Diagnostics Auto-Heal Loop (5.4)**:
   - After `edit_file` or `write_file` succeeds in `core-agent`, emit `AgentEventKind::DiagnosticsRequested { diag_id, file_path }` and wait briefly (up to 1500ms, cancel-aware) for the VS Code extension to collect `vscode.languages.getDiagnostics(uri)` and respond via RPC `agent/diagnostics`.
   - Append any returned errors/warnings directly to the tool result in the Agent conversation history so the LLM iteratively self-heals until diagnostics are clean.

## Protocol Changes

1. `crates/core-protocol/src/agent.rs`:
   - Add `AgentEventKind::DiagnosticsRequested { diag_id: String, file_path: String }`.
   - Add `AgentDiagnosticsParams { diag_id: String, diagnostics: String }` and `AgentDiagnosticsResult { diag_id: String, resolved: bool }`.
2. `crates/core-protocol/src/ts_export.rs` -> `npm run codegen:protocol` -> `packages/shared-protocol/generated.ts`.
3. `crates/core-daemon/src/handlers/mod.rs` & `crates/core-daemon/src/main.rs`:
   - Wire `DiagnosticsRegistry` into `AppState` and `AgentRunner`, handle `agent/diagnostics`.
4. `docs/PROTOCOL.md`:
   - Document `agent/diagnostics` RPC and `diagnostics_requested` agent event.

## Non-Goals & Safety

- Headless/test invocations without an extension responder must never hang: `DiagnosticsRegistry::wait_for_diagnostics` uses a bounded timeout (`1500ms`) and returns `None` if no response arrives or the request is cancelled.
- Diagnostic payload is capped at 15 entries (Errors & Warnings) on the extension side to keep context bounded.
- All modified files remain strictly under 300 lines (hard limit 400).
