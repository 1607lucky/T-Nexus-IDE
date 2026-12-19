# Changelog

All notable changes to **T-Nexus IDE** are documented in this file.

## [0.1.0] - 2026-12-19

### Added
- **Core Architecture**: Thin VS Code shell + thick Rust Core Engine (`tnexus-daemon` over NDJSON-RPC 2.0) with `ts-rs` automatic Rust → TypeScript protocol sync and 9 automated quality gates.
- **Multi-Mode & Multi-Tab Concurrent Agents**: Agent, Plan, Debug, and Chat modes; concurrent multi-tab execution with background streaming indicators, real-time `Stop` cancellation, prompt queuing, message edit/retry/fork, context compaction, and Markdown export.
- **Full `@` Context System**: `@Files`, `@Folders`, `@Symbols`, `@Git`, `@Terminal`, `@Diagnostics`, `@Docs` URL cache, `@Web` local search, `@Rules`, `@Notepads`, multi-root workspace support, and multimodal image paste/drop.
- **Codebase Indexing & Hybrid Search**: `blake3` incremental auto-indexing on save, AST-aware structural chunking, Tantivy BM25 + embedded 256-dim vector RRF reranker, and optional OpenAI/Ollama `/embeddings` API dense semantic search.
- **Editor & Git Workflows**: Inline `Cmd+K` with Accept/Reject/Follow-up CodeLens, Terminal `Cmd+K`, Tab completion with Next Edit Prediction & LSP auto-import, native Side-by-Side Diff review for Shadow Checkpoints, dual-state rollback, AI Commit Message, AI Code Review, Merge Conflict AI CodeLens, and Git Worktree manager.
- **MCP & Multi-Provider LLM**: Stdio + Streamable HTTP/SSE MCP client with live Settings status dashboard, native Anthropic Messages API + OpenAI/Gemini/DeepSeek/Ollama/OpenRouter presets, proxy/custom headers, secret redaction, and `fallback_model` auto-failover.
- **Productization & i18n**: Standalone macOS `T-Nexus IDE.app` with custom `.icns` icon, zero repo `.t-nexus/` pollution, 简体中文 / English UI switching, `scripts/build-app.sh`, `scripts/package-dmg.sh`, GitHub Actions multi-platform release workflow, and full Rust E2E test suite.
