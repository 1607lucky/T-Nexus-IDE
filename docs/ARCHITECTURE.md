# T-Nexus IDE Architecture

## High-Level Topology

```text
+-----------------------------------------------------------------------+
|  Standalone Web IDE                                                  |
|  ├── packages/web-ide     (Welcome, explorer, editor, chat shell)     |
|  ├── packages/webview-ui  (React + Vite Agent/Chat UI)                |
|  └── crates/core-web      (localhost HTTP/WS host, no VS Code runtime)|
|  Optional: packages/extension VS Code bridge                          |
+----------------------------------+------------------------------------+
                                   | NDJSON-RPC 2.0 over localhost TCP
+----------------------------------v------------------------------------+
|  Rust Core Engine (`tnexus-daemon`)                                   |
|  NDJSON-RPC over stdio by default; IDE sessions may use localhost TCP |
|  ├── core-protocol    Canonical RPC types & event schemas             |
|  ├── core-llm         OpenAI-compatible streaming + Tool Calling      |
|  ├── core-index       ignore + blake3 manifest + Tantivy BM25         |
|  ├── core-edit        3-tier Fast Apply fuzzy search/replace + diff   |
|  ├── core-checkpoint  Shadow snapshots under `~/.t-nexus/workspaces/` |
|  ├── core-pty         Cross-platform workspace command runner         |
|  └── core-agent       Multi-step ReAct loop + built-in workspace tools|
+-----------------------------------------------------------------------+
```

## Workspace & Data Isolation

- Runtime index and checkpoints live under `~/.t-nexus/workspaces/<hash>/` so Git repositories stay clean:
  - `index/` — Tantivy index + `manifest.json` (`blake3` hashes)
  - `checkpoints/` — Pre-edit file backups (`meta.json` + `blobs/`)
- Optional workspace MCP config may still be read from `<workspace>/.t-nexus/mcp.json` and `<workspace>/.cursor/mcp.json`.
- User IDE profile data (rules, memories, MCP, notepads, docs cache) lives in `~/.t-nexus/` (configured via `branding/product.json`).
- The extension declares `extensionKind: workspace` so SSH / WSL / Dev Container hosts run the daemon next to the remote workspace files.
- With `TNEXUS_HOST_UI=1`, Agent shell commands and browser tools round-trip to the VS Code host instead of a headless PTY.

## Architecture Decision Records

See `docs/ADR/` for immutable technical decisions:
- [ADR-0001: VS Code Shell + Rust Core Engine](./ADR/0001-vscode-shell-rust-core.md)
