# Spec 014: Terminal `Cmd+K` Shell Generator & Workspace Memories (Sprint 11)

## Goal

Close Cursor-parity items **3.7** and **7.2** from `docs/ROADMAP_CURSOR_PARITY.md`:
1. **Terminal `Cmd+K` Shell Command Generator (3.7)**:
   - Add `packages/extension/src/terminalAi.ts` and command `t-nexus.terminalCommand` bound to `cmd+k` / `ctrl+k` when `terminalFocus`.
   - Prompts the user for a natural-language shell task, sends it to `tnexus-daemon` (`edit/inline`) with OS/platform context, strips any markdown fences, and presents a confirmation QuickPick (**Run in Terminal** / **Insert without running** / **Cancel**) before calling `terminal.sendText`.
2. **Workspace Long-Term Memories (7.2)**:
   - Load `.t-nexus/memories.md` inside `crates/core-agent/src/rules.rs` and inject it into the Agent System Prompt alongside workspace rules (bounded within the 12KB safety cap).
   - Add an **Edit Memories (.t-nexus/memories.md)** quick button in `packages/extension/src/settingsPanel.ts` (creates a starter template if missing).

## Constraints

- Zero external dependencies; all files <= 300 lines; all functions <= 80 lines.
- All 9 quality gates pass with 0 errors, 0 warnings.
