# Spec 016: Multi-Root Workspace Support & GFM Markdown Tables (Sprint 13)

## Goal

Close Cursor-parity item **6.4** and polish Markdown rendering based on real-world multi-root workspace testing:

1. **Multi-Root Workspace Support (6.4)**:
   - `crates/core-protocol/src/agent.rs`: add optional `workspace_roots?: string[]` to `AgentRunParams` (backwards-compatible with `workspace_root`).
   - `crates/core-agent/src/sandbox.rs`: add `resolve_multi_root(roots, rel)` supporting `<folder_name>/<rel_path>` resolution across all workspace folders while enforcing `.t-nexusignore` and sensitive file protection on every root.
   - `crates/core-agent/src/tools/` (`explore.rs`, `fs.rs`, `system.rs`, `mod.rs`):
     - `list_dir` at `.` in multi-root mode lists all workspace folder roots (`<name>/ (<abs_path>)`).
     - `grep_search` and `search_codebase` search across all workspace folders and prefix matches with `<folder_name>/`.
     - `read_file`, `edit_file`, `write_file` resolve `<folder_name>/...` to the right root and create checkpoints in that root.
   - `packages/extension/`:
     - `config.ts`: add `getWorkspaceFolders()`.
     - `contextBridge.ts`: include all workspace folders (`Workspace folders (N): ...`) inside `<ide_state>`.
     - `chatViewProvider.ts`: pass `workspace_roots` in `agent/run` and index all workspace folders on Re-index.
     - `extension.ts`: background-index all workspace folders on startup and re-index the saved file's owning folder on save.
2. **GFM Markdown Table Rendering (`packages/webview-ui/src/components/MarkdownBody.tsx`)**:
   - Parse consecutive pipe-delimited table blocks (`| h1 | h2 |` + `|---|---|` + rows) into proper HTML `<table>` elements styled with `--vscode-*` variables.

## Constraints

- 100% backwards-compatible with single-root workspaces.
- All files <= 300 lines; all functions <= 80 lines; 9 quality gates pass with 0 errors, 0 warnings.
