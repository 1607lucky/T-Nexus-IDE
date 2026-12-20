# T-Nexus IDE — Web AI Workbench 交接与对齐文档（完整打包版）

> **用途**：本文件用于无损交接给下一位 AI / 开发者继续推进。请先通读 [AGENTS.md](../AGENTS.md) 与本文件再动代码。

---

## 1. 产品定位与用户硬性要求（必须严格遵守，禁止违背）

1. **纯 AI 交互工作台定位**：
   - Web 端（`http://127.0.0.1:3847`）**只做与 AI 交互的入口**，**不需要**内置文件树或代码编辑器（看/改文件通过本地 Cursor / VS Code 打开）。
   - 已移除旧的 `EditorPane.tsx`、`Explorer.tsx`、`Welcome.tsx`、`web.css`，不要再加回内置代码编辑器。
2. **全面对齐 Grok Build.app（视觉 + 交互 + 业务规则）**：
   - 审核条必须停靠在输入框正上方（`796px` 居中对齐），且**不能在消息流与停靠条里重复渲染两遍**。
   - **禁止在 UI 按钮/提示上显示快捷键文字**（如 `(⌘K)`、`(Enter)`、`⌘B` 等），按钮尺寸保持紧凑协调。
   - **禁止重复造轮子 / 硬写复杂工具**：凡有成熟开源库（Apache-2.0 / MIT）的，优先复用（例如 Diff 用 `diff` + `diff2html`，搜索用 ripgrep 的 `grep-searcher`/`grep-regex`，HTML 转 Markdown 用 `htmd`，宽容 JSON 用 `json5`，Base64 用 `base64`）。
3. **关键交互红线（此前踩过的坑，禁止回退）**：
   - **中文输入法（IME）保护**：所有 `<input>` / `<textarea>` 的 `onKeyDown` 必须判断 `e.nativeEvent.isComposing || e.keyCode === 229`（`Composer.tsx` 还包含 `onCompositionStart/End` 时间窗防抖），严禁中文选字回车直接发送消息。
   - **会话列表禁止乱跳**：侧边栏会话按 `pinned` + 稳定 `createdAt` 排序，切换会话或收到回复后**严禁**把第 2 个会话顶到第 1 位。
   - **未绑定项目严格隔离**：未绑定本地项目/工作空间的会话，**严禁**调用本地工具或访问任何本地路径（后端 `host.rs` 强制降级为纯聊天 `chat/send` 且 `workspace_root: null` + 系统提示词防 `<｜DSML｜...>` 工具标签泄露；前端 `MarkdownBody.tsx` 同时兜底过滤 `<｜DSML｜...>` 残留）。
   - **非深色模式视觉一致**：浅色/深色/跟随系统三态无缝切换，`index.html` 内联 `<head>` 主题脚本防止刷新闪屏。
   - **会话框禁止横向滚动**：对话区 `overflow-x: hidden`，底部不能被审阅栏/输入框遮挡；自动跟随滚动仅在用户主动向上滚时脱离，且提供回到底部按钮。
   - **服务重启状态复位**：`tnexus-web` 启动时调用 `sessions::reset_inflight_tabs()` 清理残留的 `busy`/`streaming`/未决审批状态。
   - **统一校验节奏**：平时改完跑针对性构建/测试即可，**等用户明确说“校验”时再跑完整 `./scripts/verify.sh`**。

---

## 2. 工程红线与当前接近上限的文件（`AGENTS.md` 速查）

- **文件行数硬限**（`node ./scripts/check-code-limits.mjs`）：`.rs` / `.ts` / `.tsx` **> 300 行警告，> 400 行失败**。
- **函数与代码质量**：函数目标 ≤ 80 行（Rust 已开启 `clippy::too_many_lines` + `-D warnings`），参数 ≤ 6 个，TS 禁止 `any`，禁止空 `catch {}`，Rust 禁止 `println!`。
- **开源协议白名单**：仅允许 Apache-2.0 / MIT / BSD / ISC / Unlicense（禁止 GPL/AGPL）。
- **当前已接近 400 行上限的文件（后续修改务必拆模块，勿直接往里堆代码）**：
  - `packages/webview-ui/src/components/Composer.tsx`（399 行）
  - `packages/webview-ui/src/hooks/useNexusSession.ts`（397 行）
  - `packages/extension/src/chatViewProvider.ts`（394 行）
  - `crates/core-agent/src/runner.rs`（392 行）
  - `crates/core-web/src/host.rs`（389 行）
  - `crates/core-agent/src/tool_loop.rs`（383 行）
  - `packages/web-ide/src/NewSessionModal.tsx`（382 行）

---

## 3. 已完成功能清单与代码地图

### 3.1 前端 Web 工作台（`packages/web-ide/src` + `packages/webview-ui/src`）
- **三栏产品级外壳**：
  - 左侧边栏 [Sidebar.tsx](file:///Users/1607hi/data/mycode/T-Nexus-IDE/packages/web-ide/src/Sidebar.tsx) + [sidebarGroups.ts](file:///Users/1607hi/data/mycode/T-Nexus-IDE/packages/web-ide/src/sidebarGroups.ts)：按项目/工作空间分组、新建/内联重命名/置顶/删除会话、状态筛选（全部/运行中/待审核/置顶）、待审核橙色徽标。
  - 顶部上下文栏 [ContextHeader.tsx](file:///Users/1607hi/data/mycode/T-Nexus-IDE/packages/web-ide/src/ContextHeader.tsx) + [RunningTasksPill.tsx](file:///Users/1607hi/data/mycode/T-Nexus-IDE/packages/web-ide/src/RunningTasksPill.tsx)：项目/工作空间展示与快速绑定、双击直接重命名会话、**对齐本机 Antigravity IDE 的后台进程任务管理（「N 个任务运行中」胶囊 + 下拉面板）**：接通 daemon `jobs/list` / `jobs/kill` / `jobs/stdin` 与 `/api/jobs*`，**仅展示** Agent 通过 `run_background` 启动的真实后台进程（不混入 AI 会话），支持实时日志查看、发送 stdin 与一键停止进程。
  - 右侧检查器 [InspectorDrawer.tsx](file:///Users/1607hi/data/mycode/T-Nexus-IDE/packages/web-ide/src/InspectorDrawer.tsx) + [GitPanel.tsx](file:///Users/1607hi/data/mycode/T-Nexus-IDE/packages/web-ide/src/GitPanel.tsx)：本次变更审阅、Git 实时分支切换/新建/变更 Diff/一键提交/Worktree 合并回主仓库、快捷终端命令执行、任务清单、索引状态、消息与 Token 统计。
- **新建/绑定会话与原生弹窗**：
  - [NewSessionModal.tsx](file:///Users/1607hi/data/mycode/T-Nexus-IDE/packages/web-ide/src/NewSessionModal.tsx) + [TargetSections.tsx](file:///Users/1607hi/data/mycode/T-Nexus-IDE/packages/web-ide/src/TargetSections.tsx)：支持项目/工作空间切换、原生系统文件选择器（macOS `osascript` / Linux `zenity` / Windows PowerShell）、不存在时内联创建并自动选中、Git Worktree 隔离创建、`Esc` 关闭。
- **设置中心**：
  - [SettingsModal.tsx](file:///Users/1607hi/data/mycode/T-Nexus-IDE/packages/web-ide/src/SettingsModal.tsx)、[SettingsTabs.tsx](file:///Users/1607hi/data/mycode/T-Nexus-IDE/packages/web-ide/src/SettingsTabs.tsx)、[PermissionsTab.tsx](file:///Users/1607hi/data/mycode/T-Nexus-IDE/packages/web-ide/src/PermissionsTab.tsx)、[ExtensionsTab.tsx](file:///Users/1607hi/data/mycode/T-Nexus-IDE/packages/web-ide/src/ExtensionsTab.tsx)：模型与 API 连通性测试、3 档权限策略（询问/自动/全放行）与命令白名单/黑名单、主题/语言/本地编辑器/代理/浏览器桌面通知授权、Rules 在线增删改开关、MCP 在线增删与实时探测状态。
- **Diff 审阅与命令面板**：
  - [DiffModal.tsx](file:///Users/1607hi/data/mycode/T-Nexus-IDE/packages/web-ide/src/DiffModal.tsx)：基于 `diff` + `diff2html`，支持分栏/行内切换、多文件 `‹ 1/N ›` 连续审阅、本地打开、回滚/保留、`Esc` 关闭。
  - [CommandPalette.tsx](file:///Users/1607hi/data/mycode/T-Nexus-IDE/packages/web-ide/src/CommandPalette.tsx)：命令/项目/工作空间/历史会话模糊搜索。
- **对话体验（`packages/webview-ui`）**：
  - [ApprovalCards.tsx](file:///Users/1607hi/data/mycode/T-Nexus-IDE/packages/webview-ui/src/components/ApprovalCards.tsx)：停靠式审核条（单行 796px 对齐、危险命令风险提示、始终允许该命令、附带原因拒绝）。
  - [ReviewBar.tsx](file:///Users/1607hi/data/mycode/T-Nexus-IDE/packages/webview-ui/src/components/ReviewBar.tsx)：与输入框等宽对齐，按最早检查点展示同文件累计 Diff。
  - [Composer.tsx](file:///Users/1607hi/data/mycode/T-Nexus-IDE/packages/webview-ui/src/components/Composer.tsx) + [ComposerBar.tsx](file:///Users/1607hi/data/mycode/T-Nexus-IDE/packages/webview-ui/src/components/ComposerBar.tsx)：3 档权限胶囊、可点击上下文进度环（一键 `/compact`）、拖拽文件/图片高亮、中文 IME 保护。
  - [ThinkingBlock.tsx](file:///Users/1607hi/data/mycode/T-Nexus-IDE/packages/webview-ui/src/components/ThinkingBlock.tsx)、[MessageBlocks.tsx](file:///Users/1607hi/data/mycode/T-Nexus-IDE/packages/webview-ui/src/components/MessageBlocks.tsx)、[MessageItem.tsx](file:///Users/1607hi/data/mycode/T-Nexus-IDE/packages/webview-ui/src/components/MessageItem.tsx)、[useAutoScroll.ts](file:///Users/1607hi/data/mycode/T-Nexus-IDE/packages/webview-ui/src/hooks/useAutoScroll.ts)：实时秒数思考块、波动加载动画、复制 `✓` 反馈、稳定自动跟随。

### 3.2 Web Host 后端（`crates/core-web/src`）
- `targets.rs`：项目/工作空间注册表（`~/.t-nexus/web-targets.json`）、新建、注册、Worktree 创建、移除。
- `dialog.rs`：跨平台原生文件/目录选择弹窗（`POST /api/dialog/pick`）。
- `settings.rs`、`extras.rs`、`extras_crud.rs`：设置持久化、API 测速、本地编辑器打开、Rules/MCP 完整 CRUD 与 `mcp/status` 探测。
- `git.rs`、`http_git.rs`：`/api/git/status|diff|commit|checkout|merge-worktree`、`/api/terminal/exec`。
- `skills_cmd.rs`、`context.rs`、`files.rs`：内置斜杠命令 + `.t-nexus/skills/` 与 `~/.t-nexus/skills/` 自动扫描、`@git` / `@file` / `@folder/` 上下文注入、未绑定会话清洗。
- `host.rs`、`sessions.rs`：按会话 `targetPath` 隔离、重启清理 `busy` 状态。

### 3.3 Agent / LLM / PTY / Protocol（Rust Core）
- **Protocol**（[agent.rs](file:///Users/1607hi/data/mycode/T-Nexus-IDE/crates/core-protocol/src/agent.rs)、[generated.ts](file:///Users/1607hi/data/mycode/T-Nexus-IDE/packages/shared-protocol/generated.ts)、[PROTOCOL.md](file:///Users/1607hi/data/mycode/T-Nexus-IDE/docs/PROTOCOL.md)）：已同步 `permission_mode`、`cwd`/`preview`/`risk_reason`、`reason`。
- **`core-llm`**：流式 `stream_options.include_usage` 真实 Token 解析、同时兼容 `reasoning_content`（DeepSeek）与 `reasoning`（Grok/OpenRouter）、Anthropic Prompt Caching（`cache_control: ephemeral`）与多模态图片 `tool_result`。
- **`core-pty`**：`run_workspace_command_streaming` 实时去 ANSI 流式输出回调。
- **`core-agent`**：
  - 3 档权限审核 + 分段只读命令识别器（`safe_cmd.rs` + `approval.rs`）+ 危险命令风险识别 + 拒绝附带原因回传。
  - `grep_search` 已切换为 ripgrep 官方库 `grep-searcher` + `grep-regex` + `ignore`。
  - `web_fetch` 已切换为 `htmd`（HTML → 干净 Markdown）。
  - `tool_loop.rs` 已接入 `json5` 宽容参数解析 + 连续失败熔断提示 + `run_command` 实时 `ToolOutputDelta` 推送。
  - `fs.rs` 已新增 `multi_edit` 原子多处编辑、切换标准 `base64` crate、`read_file` 32KB 截断保护。
  - `history.rs` + `prompts.rs` + `context_budget.rs`：启动自动注入 `<environment>`（OS/路径/Git 分支/技术栈）、引导 `multi_edit` 与并发只读调用、超限自动 LLM 摘要压缩（`prepare_budgeted_history`）。

---

## 4. 已引入的成熟开源依赖（Apache-2.0 / MIT / Unlicense / ISC）

- 前端：`diff`、`@types/diff`、`diff2html`
- Rust：`grep-searcher`、`grep-regex`、`ignore`、`htmd`、`json5`、`base64`、`pdf-extract`（MIT）

---

## 5. 当前运行与环境状态

- **本地服务**：`./target/debug/tnexus-web` 监听 `http://127.0.0.1:3847`（自动拉起 `./target/debug/tnexus-daemon`）。
  - 如需重启：杀掉旧 `tnexus-web` 进程后重新运行 `./target/debug/tnexus-web`（需要允许网络/本地 GUI 访问以调用 LLM、macOS `osascript` 弹窗与 Cursor）。
  - 仅改前端时：`npm run build:web && npm run build:webview`，直接刷新浏览器即生效，无需重启后端。
- **最近一次验证结果**：
  - `npx prettier --write`、`cargo fmt --all`、`node ./scripts/check-code-limits.mjs`（0 失败）
  - `npm --workspace=@t-nexus/web-ide run typecheck`、`npm run lint:ts`（0 错误）、`npm run build:web`、`npm run build:webview`
  - `cargo clippy --workspace --all-targets -- -D warnings`（0 警告）
  - `cargo test -p tnexus-agent -p tnexus-llm -p tnexus-pty -p tnexus-web -p tnexus-protocol`（全部通过）
- **已知环境注意点**：
  - `cargo test -p tnexus-daemon --test daemon_tcp_e2e` 需本地回环 TCP 权限（沙盒下会被拦截，需非沙盒运行）。
  - macOS `tempfile::tempdir()` 返回 `/var/folders/...`，canonicalize 后为 `/private/var/folders/...`，写路径断言测试时需先 canonicalize。

---

## 6. 剩余可继续对齐项与最终收尾清单（供下一位 AI 接力）

### 6.1 剩余深度优化项（按优先级）
1. **PDF 读取替换硬写（已完成）**：已引入 MIT 许可 `pdf-extract 0.12`，新增 `crates/core-agent/src/tools/pdf.rs` 使用成熟 PDF 解析器提取文本并保留 12KB 截断与 UTF-8 边界保护；`read_file` 走 `spawn_blocking`，附带最小 PDF 单元测试。
2. **DeepSeek Reasoner 多轮工具调用 `reasoning_content` 回传（已完成）**：`ChatMessage` 新增可选 `reasoning_content`；`core-llm` 的流式与非流式响应都保留 reasoning 并在 `openai_payload.rs` 回传；`runner.rs` / `subagent.rs` / 前端 `serializeHistory` 同步保存，协议 TS 已重新生成。
3. **OpenAI 兼容接口的多模态图片工具结果（已完成）**：`openai_payload.rs` 检测工具结果中的 `IMAGE:{path}\ndata:image/...;base64,...`，在 `tool` 消息后追加只读用户 `image_url` 上下文块，并附带单元测试。
4. **跨会话项目级长期记忆 UI**：daemon 已有 `memory/extract` RPC，可在 Web 端设置/检查器中增加“项目记忆”查看/编辑/删除，并在新会话自动注入。
5. **DiffModal 与 ReviewBar 联动细化**：在多文件 Diff 弹窗中点击「保留」或「回滚」后，若还有剩余待审文件，自动切到下一个文件而不是直接关闭弹窗；以及在 `ContextHeader` 顶部直接展示当前 Git 分支徽标。
6. **代码复杂度清理**：`eslint` 目前有 0 错误、50 个 `max-lines-per-function`/`complexity` 警告，且 `Composer.tsx`（399 行）、`useNexusSession.ts`（397 行）、`runner.rs`（392 行）贴近 400 行红线，后续改动前建议优先拆分子组件/子模块。

### 6.2 最终验收（等用户说“校验”时执行）
1. 运行完整 `./scripts/verify.sh`（确保包含 Rust、Protocol codegen、TS lint/typecheck/build、code-size gate、`cargo deny` 协议检查）。
2. 按 Conventional Commits 分模块整理提交（`feat(core-web): ...`、`feat(web-ide): ...`、`feat(core-agent): ...`、`feat(core-llm): ...`、`docs(protocol): ...`）。

---

## 7. 直接复制给下一个 AI 的接力提示词

```text
请先阅读项目根目录的 AGENTS.md 和 docs/HANDOFF_WEB_WORKBENCH.md，严格遵守其中的产品定位、用户红线（禁止显示快捷键、中文 IME 保护、未绑定项目严格隔离、禁止重复造轮子优先使用 MIT/Apache 成熟库、400 行文件上限）与架构约束。
阅读完毕后，简短确认你已了解当前进度与规则，然后按照 docs/HANDOFF_WEB_WORKBENCH.md 第 6 节继续推进（或在收到我的新需求后直接开发）。未收到我明确说“校验”前，不要跑耗时的全量 ./scripts/verify.sh，只做增量编译与针对性测试即可。
```
