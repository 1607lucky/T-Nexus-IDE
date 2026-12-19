# Spec 015: Multimodal Image Paste/Drop Input (Sprint 12)

## Goal

Close Cursor-parity item **1.7** from `docs/ROADMAP_CURSOR_PARITY.md`:
1. **Protocol (`crates/core-protocol/src/chat.rs`)**:
   - Add optional `images?: string[]` (base64 data URLs) to `ChatMessage` and regenerate `packages/shared-protocol/generated.ts`.
2. **Rust LLM Multimodal Serialization (`crates/core-llm/`)**:
   - **OpenAI / Gemini / Ollama / OpenRouter**: serialize `ChatMessage` with non-empty `images` into OpenAI multimodal `content: [{ type: "text", text }, { type: "image_url", image_url: { url } }]` (messages without images keep plain string `content` for 100% compatibility).
   - **Anthropic (`crates/core-llm/src/anthropic.rs`)**: serialize `ChatRole::User` with `images` into native Anthropic `[{ type: "image", source: { type: "base64", media_type, data } }, { type: "text", text }]`.
   - Unit tests for both OpenAI and Anthropic multimodal payload serialization.
3. **Webview UI Paste & Drop (`packages/webview-ui/`)**:
   - Support `Cmd+V` pasting clipboard images and dragging & dropping image files onto the Composer (capped at 4 images per message, 2MB each).
   - Show image thumbnail previews in `ContextChips` and `MessageItem`.

## Constraints

- Zero external dependencies; all files <= 300 lines; all functions <= 80 lines.
- All 9 quality gates pass with 0 errors, 0 warnings.
