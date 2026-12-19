# T-Nexus IDE Architecture

## High-Level Topology

```text
+-----------------------------------------------------------------------+
|  VS Code Shell (Open VSX + branding/product.json)                     |
|  ├── packages/extension   (Thin TS bridge, Cmd+K, Tab, Webview host)  |
|  └── packages/webview-ui  (React + Vite Agent/Chat UI)                |
+----------------------------------+------------------------------------+
                                   | NDJSON-RPC 2.0 over stdio
+----------------------------------v------------------------------------+
|  Rust Core Engine (`tnexus-daemon`)                                   |
|  ├── core-protocol    Canonical RPC types & event schemas             |
|  ├── core-llm         OpenAI-compatible streaming + Tool Calling      |
|  ├── core-index       ignore + blake3 manifest + Tantivy BM25         |
|  ├── core-edit        3-tier Fast Apply fuzzy search/replace + diff   |
|  ├── core-checkpoint  Shadow snapshots under `.t-nexus/checkpoints/`  |
|  ├── core-pty         Cross-platform workspace command runner         |
|  └── core-agent       Multi-step ReAct loop + built-in workspace tools|
+-----------------------------------------------------------------------+
```

## Workspace & Data Isolation

- Runtime local data lives in `<workspace>/.t-nexus/`:
  - `.t-nexus/index/` — Tantivy index + `manifest.json` (`blake3` hashes)
  - `.t-nexus/checkpoints/` — Pre-edit file backups (`meta.json` + `blobs/`)
  - `.t-nexus/mcp.json` — Optional workspace stdio MCP server definitions
- User IDE profile data (in standalone VS Code fork builds) lives in `~/.t-nexus/` (configured via `branding/product.json`).

## Architecture Decision Records

See `docs/ADR/` for immutable technical decisions:
- [ADR-0001: VS Code Shell + Rust Core Engine](./ADR/0001-vscode-shell-rust-core.md)
