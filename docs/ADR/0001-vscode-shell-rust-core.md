# ADR-0001: VS Code Shell + Rust Core Engine Architecture

- **Status**: Accepted
- **Date**: 2026-12-19

## Context

T-Nexus IDE aims to deliver a Cursor-class open-source AI IDE with high performance, zero external runtime dependencies, and full compatibility with the existing VS Code extension ecosystem.

## Decision

We adopt a **two-layer hybrid architecture**:
1. **VS Code Shell** (MIT, Open VSX marketplace, minimal core fork + thin built-in TS extension + React Webview UI) for 100% plugin and muscle-memory compatibility.
2. **Rust Core Engine** (`crates/`, Apache-2.0) running as a local sidecar daemon (`tnexus-daemon`) communicating over NDJSON-RPC 2.0, owning all indexing, search, LLM streaming, Fast Apply, Agent orchestration, and shadow checkpoints.

## Consequences

- **Pros**:
  - 90% of daily development runs via `F5` in standard VS Code without recompiling VS Code source.
  - Core IP in Rust is portable to future frontends (Zed, Neovim, CLI).
  - Avoids GPL/AGPL licensing constraints while keeping the project open-source friendly.
- **Cons**:
  - Requires maintaining a strict JSON-RPC schema contract (`crates/core-protocol` + `docs/PROTOCOL.md`).
