# Spec 012: Multi-Provider Native Support — Anthropic, Gemini, Ollama, DeepSeek, OpenRouter (Sprint 9)

## Goal

Close Cursor-parity item **9.1** from `docs/ROADMAP_CURSOR_PARITY.md` so users can connect directly to major LLM providers (or local Ollama) from inside T-Nexus IDE with zero proxy/backend:

1. **Native Anthropic Messages API (`crates/core-llm/src/anthropic.rs`)**:
   - Auto-detected when `config.base_url` targets `api.anthropic.com` or ends with `/messages`.
   - Translates canonical `ChatMessage` (including `System`, `Assistant` + `tool_calls`, `Tool` results) and OpenAI-style tool schemas into Anthropic Messages API format (`x-api-key`, `anthropic-version: 2023-06-01`, `input_schema`, `tool_use` / `tool_result` blocks).
   - Consumes Anthropic SSE streams (`content_block_start`, `content_block_delta` for `text_delta`, `thinking_delta`, and `input_json_delta`), emitting `StreamDelta::Text` / `StreamDelta::Reasoning` and returning `(String, Vec<ToolCall>)`.
   - Reuses `redact_messages` (secret redaction) and `retry.rs` (including HTTP `529` Anthropic overloaded).
2. **One-Click Provider Presets in T-Nexus Settings (`packages/extension/src/settingsPanel.ts`)**:
   - Quick-fill buttons for **OpenAI**, **Anthropic**, **Gemini**, **DeepSeek**, **Ollama (Local)**, and **OpenRouter** so switching providers takes 1 click.

## Constraints

- Zero protocol breaking changes (no new required RPC fields).
- All files <= 300 lines (hard limit 400); all functions <= 80 lines; zero `println!`.
- Unit tests cover Anthropic request conversion and SSE stream parsing (`text_delta`, `thinking_delta`, `tool_use`).
