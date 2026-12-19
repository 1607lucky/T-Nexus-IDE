# Spec 010: Local Agent/Composer Orchestration Engine (Sprint 7)

## Goal

Bring Cursor-grade **Agent / Composer context orchestration** 100% locally inside `tnexus-daemon` + the VS Code shell (zero cloud backend required), closing items **2.2**, **1.4 (Compact)**, and adding native workspace navigation tools:

1. **Native Workspace Navigation Tools (`crates/core-agent/src/tools/explore.rs`)**:
   - `list_dir`: lists files and subdirectories under a workspace-relative path (respecting `.t-nexusignore` and sensitive file rules, bounded to 200 entries).
   - `grep_search`: fast local substring/case-insensitive search across workspace files (using `ignore::WalkBuilder` with `.t-nexusignore` + sensitive file exclusion, bounded to 60 matches and 200 chars per line).
   - Both tools are read-only and therefore enabled in **both Agent Mode and Plan Mode**.
2. **Local Context Budget Pruning (`crates/core-agent/src/context_budget.rs`)**:
   - Before each LLM step in `AgentRunner`, apply a deterministic local budget pass (`prune_history_for_budget`):
     - Keep the System prompt and the most recent 6 messages verbatim.
     - For older `ChatRole::Tool` outputs exceeding 600 chars, truncate to a concise head + `[... N chars compacted by local context manager]` marker.
     - Never mutate the user's visible UI history; only keep the LLM request payload within a safe local budget (~96K chars).
3. **One-Click Session Compact (1.4)**:
   - Add a **Compact** button in the Webview `Header` (enabled when the session has >= 4 messages and is not busy).
   - Clicking Compact sends a local `chat/send` summarization prompt (or compacts locally in Webview/Extension) — specifically, let's summarize older turns via a clean client-side/daemon `session/compact` flow or directly via the active LLM (`chat/send`) and replace the conversation with a compact `<conversation_summary>` message so users can continue long tasks seamlessly!
4. **Automatic Active Editor & Open Tabs Awareness (2.2)**:
   - In `packages/extension/src/contextBridge.ts`, `prependAttachments` automatically prepends a lightweight `<ide_state>` block containing:
     - Active file path + 1-based cursor line (if an editor is open)
     - Up to 8 currently open tab relative paths
   - Zero manual `@file` needed for "fix this" / "explain current file" prompts.

## Constraints

- Zero external servers or cloud dependencies.
- All files remain <= 300 lines (hard limit 400); all functions <= 80 lines.
- All 9 quality gates in `scripts/verify.sh` must pass with 0 errors, 0 warnings.
