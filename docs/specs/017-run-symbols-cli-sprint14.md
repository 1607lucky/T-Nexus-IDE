# Spec 017: Shell Code Block Run, @symbols & @folder Mentions, and CLI Launcher (Sprint 14)

## Goal

Polish everyday Cursor-parity ergonomics across 3 high-impact areas:
1. **Shell Code Block `Run` Button (3.2)**:
   - In `packages/webview-ui/src/components/MarkdownBody.tsx`, show a **Run** button next to Copy/Apply for shell/bash/zsh/sh/cmd/powershell fenced blocks.
   - Sends `terminal/runCode` to the extension (`utilityMessages.ts`), which opens/reuses the integrated terminal and executes the snippet.
2. **`@symbols` & `@folder/` Context Mentions (2.3 & 2.4)**:
   - Extend `packages/extension/src/contextBridge.ts` to suggest `@symbols` (active document LSP symbols via `vscode.executeDocumentSymbolProvider`) and workspace directory prefixes (`<dir>/`) in `findWorkspaceFiles`.
   - When attached, `@symbols` injects the structured symbol outline (functions, classes, structs, line numbers) of the active file, and `<dir>/` injects the directory's file listing.
3. **`Install 't-nexus' command in PATH` (11.4)**:
   - Add `t-nexus.installCli` command in `packages/extension/src/terminalAi.ts` + `package.json`, creating a `t-nexus` executable shim in `/usr/local/bin/t-nexus` (falling back to `~/.local/bin/t-nexus` if `/usr/local/bin` is not writable) that launches `T-Nexus IDE.app` with `env -u ELECTRON_RUN_AS_NODE`.

## Constraints

- All files <= 300 lines; all functions <= 80 lines; 9 quality gates pass with 0 errors, 0 warnings.
