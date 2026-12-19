# Feature Spec: Auto-Index on Save, Slash Commands, Secret Redaction & Token Estimate (Sprint 5)

- **Status**: Implemented
- **Owner**: Antigravity
- **Affected Crates / Packages**: `core-llm`, `packages/extension`, `packages/webview-ui`, `docs/ROADMAP_CURSOR_PARITY.md`

## 1. Goal & Non-Goals

- **Goal**:
  - Automatically trigger debounced incremental `index/build` whenever a workspace document is saved.
  - Support `/` slash commands in the Composer (built-in `/review`, `/test`, `/explain`, `/fix` plus custom `.t-nexus/commands/*.md` files).
  - Automatically redact high-confidence secrets (API keys, GitHub tokens, AWS keys, PEM private keys) in `core-llm` before outbound LLM requests.
  - Display a live `~N tok` context size estimate in the Composer bar.
- **Non-Goals**:
  - Exact model-specific BPE tokenization (fast deterministic heuristic `ceil(chars / 4)` is sufficient for live UI feedback).
  - File-system watcher daemon outside VS Code save events (VS Code `onDidSaveTextDocument` covers interactive edits with zero extra crate dependencies).

## 2. Protocol & Public Interfaces

- `crates/core-llm/src/redact.rs`:
  - `redact_secrets(input: &str) -> String`
  - `redact_messages(messages: &[ChatMessage]) -> Vec<ChatMessage>`
- Extension <-> Webview messages:
  - Webview -> Extension: `commands/list` `{ query: string }`
  - Extension -> Webview: `commands/listResult` `{ commands: SlashCommandItem[] }`

## 3. Module Decomposition

Every file stays under 300 lines and every function stays under 80 lines:

- `crates/core-llm/src/redact.rs`: Secret pattern redactor + unit tests.
- `crates/core-llm/src/lib.rs`: Apply `redact_messages` in `send_chat_request` before transmitting outbound JSON.
- `packages/extension/src/slashCommands.ts`: Built-in + `.t-nexus/commands/*.md` loader.
- `packages/extension/src/extension.ts` & `utilityMessages.ts`: Debounced `onDidSaveTextDocument` incremental index trigger + `commands/list` handler.
- `packages/webview-ui/src/components/Composer.tsx`, `hooks/useNexusSession.ts`, `hooks/sessionEvents.ts`, `App.tsx`: `/` autocomplete menu + live `~N tok` indicator.

## 4. Failure Modes, Cancellation & Security

- **Redaction Safety**: Redaction operates on a cloned `Vec<ChatMessage>` so local session history is untouched while outbound payloads never leak detected secrets.
- **Save Debounce**: 1500ms debounce prevents excessive `index/build` calls during rapid multi-file saves.

## 5. Test Plan

1. `core-llm`: Unit tests in `redact.rs` verifying redaction of `sk-...`, `ghp_...`, `AKIA...`, PEM private keys, while preserving normal code.
2. Full 9-gate check: `npm run fmt && npm run verify` (0 errors, 0 warnings).
