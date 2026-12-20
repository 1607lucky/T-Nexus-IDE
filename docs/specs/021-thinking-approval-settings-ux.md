# Feature Spec: Thinking, command review, and settings UX

- **Status**: Approved
- **Owner**: Agent
- **Affected Crates / Packages**: `packages/webview-ui`, `packages/extension`

## 1. Goal & Non-Goals

- **Goal**: Align three Cursor-facing surfaces the user called out: thinking disclosure, shell command review, and the settings center.
- **Non-Goals**: New JSON-RPC methods; cloud Cursor Settings account pages; pixel-perfect Cursor CSS.

## 2. Protocol & Public Interfaces

No protocol change. Existing `reasoning_delta`, `command_approval_required`, and `agent/approve` stay. Webview `ChatMessage` may keep local-only `reasoningStartedAt` / `reasoningEndedAt`. Settings still posts the same save payload.

## 3. Module Decomposition

- `ThinkingBlock.tsx`: live “Thinking”, then “Thought for Ns”, click to expand.
- `ApprovalCards.tsx`: Run / Skip / Always run command card.
- `settingsHtml.ts` plus split style/markup/script modules, left-nav Cursor-like settings.
- Keep every `.ts` / `.tsx` file ≤ 400 lines.

## 4. Failure Modes, Cancellation & Security

- Skip maps to existing reject (`approved: false`).
- Always run still posts `config/allowCommand` then approve.
- Settings save failures stay on the existing VS Code error path.

## 5. Test Plan

- `./scripts/verify.sh`
- Manual: thinking expands while streaming and collapses with duration; command card Run/Skip; settings sidebar switches Models / Agents / MCP / Rules / Indexing / Privacy.
