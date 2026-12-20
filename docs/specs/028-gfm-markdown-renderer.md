# Feature Spec: Use a GFM Markdown renderer for session transcripts

- **Status**: Implemented
- **Owner**: Agent
- **Affected Crates / Packages**: `packages/webview-ui`

## 1. Goal & Non-Goals

- **Goal**: Render assistant Markdown with the same class of parser Cursor / Grok Build uses for conversation text: CommonMark + GFM via micromark (`react-markdown` + `remark-gfm`). Keep the existing transcript look, code-card actions, `file:line` jumps, and safe link handling.
- **Non-Goals**: Copy Cursor’s proprietary `ui-markdown` bundle, Mermaid, math, raw HTML, cloud rendering, or editor-grade highlighting.

## 2. Protocol & Public Interfaces

- No new JSON-RPC methods.
- Existing webview messages stay: `editor/openExternal`, `editor/openFile`, `editor/applyCode`, `terminal/runCode`.
- `MarkdownBody` remains the only transcript entry: `<MarkdownBody content={string} />`.

## 3. Module Decomposition

- `MarkdownBody.tsx`: `react-markdown` + `remark-gfm`, maps nodes onto current `tnexus-md-*` / code-card UI.
- `markdownFileLinks.ts`: remark plugin that turns `path.ext:line` into `fileline:` links.
- Remove the hand-written `markdownBlocks.ts` and `markdownInline.tsx` parsers.
- Keep `markdown.css` as the visual source of truth.
- Each source file stays ≤ 400 lines.

## 4. Failure Modes, Cancellation & Security

- `javascript:` URLs stay unclickable.
- Angle autolinks such as `<http://127.0.0.1:8000>` open the bare URL.
- Unclosed fences during streaming still render as a code card.
- External `http(s)` links go through `editor/openExternal`; other hrefs go through `editor/openFile`.
- Session links render as buttons, not `<a href="http...">`. The VS Code webview host already opens http(s) anchors, so a real href plus `editor/openExternal` would open two pages.

## 5. Test Plan

- Preview: headings, lists, tables, quotes, fences, `<http://127.0.0.1:8000>`, bare URLs, `file:line`.
- Load the saved history session that previously froze the webview.
- `./scripts/verify.sh`
