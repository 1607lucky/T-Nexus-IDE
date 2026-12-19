# Feature Spec: Plan Mode, Command Approval & Graphical T-Nexus Settings (Sprint 4)

- **Status**: Implemented
- **Owner**: Antigravity
- **Affected Crates / Packages**: `core-protocol`, `core-agent`, `core-daemon`, `packages/shared-protocol`, `packages/extension`, `packages/webview-ui`, `docs/PROTOCOL.md`

## 1. Goal & Non-Goals

- **Goal**:
  - Add **Plan Mode** (`plan_only: true` on `AgentRunParams`) restricting the Agent to read-only tools (`search_codebase`, `read_file`) to produce a concrete implementation plan before edits.
  - Add **Human-in-the-Loop Command Approval** (`agent/approve` RPC + `AgentEventKind::CommandApprovalRequired`) with an `Auto-run` toggle and a built-in dangerous-command denylist (`rm -rf`, `sudo`, `git push --force`, `git reset --hard`, etc.) that always requires explicit confirmation.
  - Replace raw VS Code settings search for **T-Nexus Settings** with a dedicated graphical **T-Nexus Settings** Webview panel (Models, API Key, Auto-run, Tab Completion, MCP config shortcut, Workspace Rules shortcut).
- **Non-Goals**:
  - Per-file write approval prompts (covered by ReviewBar + Checkpoints).
  - Full OAuth MCP server management UI.

## 2. Protocol & Public Interfaces

### Rust Protocol Additions (`crates/core-protocol/src/agent.rs`)

- `AgentRunParams`: add `#[serde(default)] pub plan_only: bool` and `#[serde(default = "default_auto_run")] pub auto_run: bool`.
- `AgentEventKind`: add `CommandApprovalRequired { approval_id: String, command: String, dangerous: bool }`.
- `AgentApprovalParams { approval_id: String, approved: bool }` and `AgentApprovalResult { approval_id: String, resolved: bool }`.
- JSON-RPC method: `agent/approve` -> `AgentApprovalParams` -> `AgentApprovalResult`.

## 3. Module Decomposition

Every file stays under 300 lines and every function stays under 80 lines:

- `crates/core-agent/src/approval.rs`: `ApprovalRegistry` (`oneshot` map) + `is_dangerous_command` detector + unit tests.
- `crates/core-agent/src/tools/mod.rs`: `read_only_tool_definitions()` for Plan mode.
- `crates/core-agent/src/runner.rs`: Honor `plan_only` and `auto_run` / `is_dangerous_command`, emit `CommandApprovalRequired` and await `ApprovalRegistry::wait`.
- `crates/core-daemon/src/handlers/mod.rs` & `main.rs`: Wire `ApprovalRegistry` and `agent/approve` handler.
- `packages/extension/src/settingsPanel.ts`: Dedicated graphical T-Nexus Settings Webview panel.
- `packages/webview-ui/src/components/{MessageItem,Composer}.tsx` & `hooks/{sessionEvents,useNexusSession}.ts`: Plan mode option, Auto-run toggle, and inline Run/Reject approval card.

## 4. Failure Modes, Cancellation & Security

- **Cancellation**: Waiting for command approval selects against `CancellationToken`; clicking Stop immediately unblocks and cleans up the pending approval entry.
- **Dangerous Commands**: Always require manual approval regardless of `auto_run`.

## 5. Test Plan

1. `core-agent`: Unit tests for `is_dangerous_command`, `ApprovalRegistry` resolve/cancel, and `read_only_tool_definitions`.
2. `core-protocol`: `ts_export::generated_ts_is_in_sync`.
3. Full 9-gate check: `npm run fmt && npm run verify` (0 errors, 0 warnings).
