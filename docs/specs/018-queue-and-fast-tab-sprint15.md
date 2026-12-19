# Spec 018: Message Queue While Busy & Fast Tab Completion (Sprint 15)

## Goal

Close Cursor-parity items **1.6** and **4.4** from `docs/ROADMAP_CURSOR_PARITY.md`:
1. **Message Queue While Running (1.6)**:
   - Keep the Composer textarea interactive while `busy === true` so users can type follow-up instructions without waiting.
   - Submitting while `busy` pushes the prompt onto a `queuedPrompts` list displayed cleanly above the Composer (with per-item remove button).
   - When `busy` transitions from `true` to `false`, the head of `queuedPrompts` automatically dispatches.
2. **Low-Latency Tab Completion (4.4)**:
   - Add `tnexus.completion.model` setting (`packages/extension/package.json`, `config.ts`, `settingsPanel.ts`) allowing a dedicated low-latency FIM model independent of the main Agent model.
   - Add a 64-entry in-memory LRU prefix cache and 250ms debounce with cancellation awareness in `packages/extension/src/inlineCompletion.ts`.

## Constraints

- Zero external dependencies; all files <= 300 lines; all functions <= 80 lines.
- All 9 quality gates pass with 0 errors, 0 warnings.
