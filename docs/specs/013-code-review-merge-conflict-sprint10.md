# Spec 013: AI Code Review & Merge Conflict Smart Resolver (Sprint 10)

## Goal

Close Cursor-parity items **8.2** and **8.3** from `docs/ROADMAP_CURSOR_PARITY.md`:
1. **AI Code Review (`t-nexus.reviewChanges`)**:
   - Exposed in the Source Control (`scm/title`) toolbar and Command Palette.
   - Collects current workspace Git diff (staged + unstaged, bounded to 12K chars), sends it through `tnexus-daemon` (`edit/inline`) with a structured Bugbot-style review prompt (severity levels `[CRITICAL] / [HIGH] / [MEDIUM] / [LOW]`, `file:line`, bugs, security, performance), and opens the resulting Markdown report in an editor tab.
2. **Merge Conflict Smart Resolver (`packages/extension/src/mergeConflict.ts`)**:
   - Registers a `CodeLensProvider` scanning for `<<<<<<<` / `=======` / `>>>>>>>` conflict markers in open files.
   - Displays a **`$(sparkle) Resolve with T-Nexus AI`** CodeLens directly above every conflict block.
   - Clicking the CodeLens sends the conflict block + surrounding 20 lines of context to `tnexus-daemon` (`edit/inline`), strips any accidental markdown fences, and replaces the conflict range via `vscode.WorkspaceEdit` (undoable with `Cmd+Z`).

## Constraints

- Thin extension bridge reusing existing `tnexus-daemon` `edit/inline` RPC (zero new backend/protocol churn).
- All files <= 300 lines; all functions <= 80 lines; 9 quality gates passing with 0 errors, 0 warnings.
