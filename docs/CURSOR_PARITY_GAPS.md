# T-Nexus IDE ↔ Cursor 全量差异对齐台账

- **文档用途**：后续持续对齐 Cursor 的唯一差异清单。实现、验收、提测都以本文件为准。
- **对照对象**：本机正在使用的 Cursor **3.34.14**，以及 2026-11-23 / 2026-12-09 更新的当前公开文档（Grok Build / Agents Window）。禁止再用 2025 旧快捷键或旧 Cmd+K 行内编辑当验收目标。
- **代码核对日期**：2026-12-20
- **核对方式**：对照本仓库真实实现（Rust / Extension / Webview），不以 `docs/ROADMAP_CURSOR_PARITY.md` 的勾选为准。
- **状态约定**：
  - **缺失**：没有对应能力
  - **部分**：有入口或骨架，交互/协议/效果未对齐
  - **行为不一致**：有功能，但语义、默认值或结果与 Cursor 不同
  - **宣称完成但未对齐**：旧路线图已勾 `[x]`，代码证据表明未真正对齐
  - **非目标**：用户明确不做；条目留在台账，不进入后续实现队列

> 旧文件 `docs/ROADMAP_CURSOR_PARITY.md` 把绝大多数条目标成已完成。那份清单只能当历史迭代记录，**不能当验收依据**。本台账覆盖本地 IDE 主路径、交互细节，以及 Cursor 的云端/团队能力（单独成章，避免漏记）。

### 实现后统计（2026-12-20 本地对齐轮次，待你验收）

本轮继续关闭上一份当前代码差异清单；**状态以你验收为准，下列为代码落地情况，不是最终勾选。**

| 类别 | 说明 |
| :--- | :--- |
| 本地主路径已落地，待验收 | 上一轮清单各项，以及本轮补上的：Cmd+K 选区旁评论输入、就地红绿删除行、Tab 行内 diff、终端面板内输入、hunk 删除行红底、子代理步骤列表、Debug 模式结构化卡片、按任务路由 Auto、Memories 抽取增强、CLI TUI/ACP、启动时静默检查更新、Windows 沙箱额外代理变量、关窗后 TCP daemon 续跑、Canvas 可编辑回写、Find Issues / Security Review 结构化结果页 |
| 本地仍需实机验收 | 思考耗时沿用界面本地时钟（与 Cursor 一样按经过时间显示）；Privacy Mode 按 Cursor 行为不拦截用户自己的 BYOK 模型接口；远程 SSH/WSL 索引仍需在真实远程窗口验收；macOS 安装包仍是本机 `T-Nexus IDE.app` + `scripts/package-dmg.sh` |
| 明确非目标（云端不做） | 第 19 章 Cloud Agents、Slack/Teams/GitHub SaaS、SSO/SCIM、跨设备同步、托管用量账单 |

第 22 章另有 7 条文档/宣称漂移；第 23 章 12 条骨架待按 Cursor 手感复验。后续改状态时同步更新本表。

---

## 0. 使用规则

1. 每完成一项，把状态改成 **已对齐**，并补：实现位置、验收步骤、样例输入/预期输出。
2. 禁止只加按钮或命令就算完成；必须能按 Cursor 的主路径走通。
3. 本地 IDE 主路径（第 1–18、20–21 章）优先于云端/团队能力（第 19 章）。第 19 章即使暂定非目标也必须留在台账里。
4. 若 Cursor 后续改交互，先改本台账，再改代码。

---

## 1. 壳层、布局与入口

| ID | Cursor | T-Nexus 现状 | 证据 | 状态 |
| :--- | :--- | :--- | :--- | :--- |
| L-01 | `Cmd+I` / `Ctrl+I` 打开 Agent 侧栏 | 主快捷键是 `Cmd+L`；没有 `Cmd+I` | `packages/extension/package.json` keybindings | 行为不一致 |
| L-02 | `Cmd+L` 切换 Chat/侧栏；选中代码 `Cmd+L` 带入上下文 | `Cmd+L` 打开聊天并带选区；`Cmd+Shift+L` 也可触发同一命令 | `package.json`、`chatViewProvider.ts` | 部分 |
| L-03 | `Cmd+.` 打开模式菜单；输入框 `Shift+Tab` 循环模式 | 模式是原生 `<select>`，运行中禁用 | `Composer.tsx` | 缺失 |
| L-04 | `Cmd+/` 循环切换模型 | 只有底部模型下拉 | `Composer.tsx` | 缺失 |
| L-05 | `Cmd+N` / `Cmd+R` 新对话；`Cmd+T` 新标签；`Cmd+[` / `Cmd+]` 前后对话 | 只有 Header `+` 与历史列表 | `Header.tsx`、`useChatTabs.ts` | 部分 |
| L-06 | `Cmd+E` 切换侧栏 / 全屏 Agent 布局 | 只有右侧 Webview | `package.json` views | 缺失 |
| L-07 | Agents Window：跨仓库、本地/云/SSH、并行 Agent、Diff/PR | 无 Agents Window | 全仓库无对应 UI | 缺失 |
| L-08 | 编辑器右键 Add to Chat / 诊断 Fix with AI / 灯炮 Code Action | 无 editor/context 菜单，无诊断 Code Action | `package.json` menus | 缺失 |
| L-09 | 状态栏 Tab 指示器、索引进度、模型/用量 | 聊天 UI 未渲染 `indexLabel`；无状态栏项 | `useNexusSession.ts` 有状态但 `App.tsx` 未使用 | 缺失 |
| L-10 | 独立安装包覆盖 macOS / Windows / Linux，应用内自动更新 | CI 产出多平台 daemon 压缩包；完整 IDE DMG 仅 macOS ARM64；更新检查只弹版本号 | `.github/workflows/release.yml`、`welcomePanel.ts` | 部分 |
| L-11 | CLI 是可执行 Agent（TUI / headless / ACP） | `t-nexus` 只是打开 App 的启动脚本，且路径写死本机 | `terminalAi.ts` `installCliCommand` | 行为不一致 |
| L-12 | 首次启动引导、登录/模型配置向导 | Welcome 页是 6 个命令按钮，无模型向导 | `welcomePanel.ts` | 部分 |
| L-13 | 默认右侧 AI 栏、品牌图标 | 有 auxiliarybar 补丁、图标、product.json | `scripts/patch-vscode-auxiliarybar.mjs`、`branding/` | 部分（需在独立壳里持续验收） |
| L-14 | daemon 崩溃后自动拉起，进行中的对话可恢复或明确失败 | 进程退出后下次 RPC 会再 `start()`；进行中的请求直接失败，无用户可见恢复 | `daemonClient.ts` | 部分 |
| L-15 | 独立 IDE 壳，不依赖 VS Code 运行时 | 已加本地网页壳 `tnexus-web` + `packages/web-ide`：打开文件、打开工作空间、创建 `.code-workspace` | `crates/core-web`、`packages/web-ide` | 部分（待验收） |

---

## 2. 对话模式

Cursor 当前主模式：**Agent / Ask / Plan / Debug**，另有 **Manual**、**Custom Modes**。T-Nexus 是 **Agent / Plan / Debug / Chat**。

| ID | Cursor | T-Nexus 现状 | 证据 | 状态 |
| :--- | :--- | :--- | :--- | :--- |
| M-01 | Ask：只读，但仍用搜索/读文件等工具探索代码库 | Chat：无工具，最多 BM25 塞 6 段，且不注入 Rules | `handlers/chat.rs`、`sessionActions.ts` | 行为不一致 |
| M-02 | Chat 模式注入 Rules / AGENTS.md | Chat 请求不走 `load_workspace_rules` | `handlers/chat.rs` | 缺失 |
| M-03 | Plan：研究代码、提问、写出可编辑计划、用户点 Build 再执行 | Plan 只是只读工具 + 一段 prompt；无计划文档、无提问卡、无 Build | `prompts.rs`、`Composer.tsx`、`MessageItem.tsx` | 部分 |
| M-04 | Plan 结束后一键切 Agent 落地 | 无 Build / Approve Plan | UI 无对应控件 | 缺失 |
| M-05 | Debug：假设、复现、插桩、修复、去掉临时日志；可要求用户复现 | 只有 Debug system prompt；无复现引导、无结构化调试 UI | `prompts.rs` | 部分 |
| M-06 | Manual：逐步暂停并征求同意 | 无 Manual 模式；仅 shell 命令审批 | `approval.rs` | 缺失 |
| M-07 | Custom Modes：自定义 prompt + 工具权限 | 无 | 无对应配置/UI | 缺失 |
| M-07b | Skill 可固定成 Mode（`/` 后 Option+Enter） | 无 Skills，更无 Use as Mode | 全仓库无 skills 加载 | 缺失 |
| M-08 | 运行中可切换后续轮次模式 | 运行中模式下拉 `disabled` | `Composer.tsx` | 缺失 |
| M-09 | Agent 工具调用无硬性 12 步上限（可长时间跑） | 扩展写死 `max_steps: 12`，协议默认也是 12，上限 clamp 30 | `chatViewProvider.ts`、`agent.rs`、`runner.rs` | 行为不一致 |
| M-10 | 达到步数上限时给出可继续入口 | 只发 error + done | `runner.rs` | 部分 |

---

## 3. Composer 输入与发送

| ID | Cursor | T-Nexus 现状 | 证据 | 状态 |
| :--- | :--- | :--- | :--- | :--- |
| C-01 | 多行输入、`Shift+Enter` 换行、`Enter` 发送 | 已有 | `Composer.tsx` | 已对齐（基础） |
| C-02 | 输入框旁 `@`、图片、附件、语音按钮 | 已有 `@`、附件、语音按钮 | `ComposerBar.tsx`、`ContextChips.tsx` | 部分（待验收） |
| C-03 | 拖入文件/文件夹成为上下文芯片 | drop 会收图片和文件路径 | `handleDropFiles` | 部分（待验收） |
| C-04 | 从资源管理器拖文件到聊天 | 同上 | 同上 | 部分（待验收） |
| C-05 | 粘贴图片，缩略图预览，发送后在消息里显示 | 最多 4 张、单张 2MB；有缩略图和消息内图片 | `ContextChips.tsx`、`MessageItem.tsx` | 部分 |
| C-06 | Agent 可用 `read_file` 读工作区图片并送视觉模型 | `read_file` 走 `read_to_string`，图片会失败 | `tools/fs.rs` | 缺失 |
| C-07 | 语音听写 `Cmd+Shift+Space`；Agents Window 语音对话 | Composer 有听写入口；托管语音对话不做 | `Composer.tsx`、`composerKeys.ts` | 部分（待验收） |
| C-08 | 模型选择器含 Auto、Max、思考强度、按模型开关 | 有 Auto 与更多菜单里的 Max/思考强度 | `ComposerBar.tsx` | 部分（待验收） |
| C-09 | 上下文占用按 Rules / Skills / MCP / 对话拆分展示 | 用 `字符数/4` 估 token，费用按固定 $3/百万 | `App.tsx`、`Composer.tsx` | 行为不一致 |
| C-10 | 真实 API usage / 账单用量 | 无 usage 字段，不读模型返回的 token | 协议无 usage | 缺失 |
| C-11 | 空状态：建议问题、最近文件、快捷操作 | 只有一句 emptyHint | `App.tsx` | 部分 |
| C-12 | 运行中输入框保持可用 | 已保持可用 | `Composer.tsx` | 已对齐（基础） |
| C-13 | 占位符提示当前模式与附件方式 | 有中英占位符 | `i18n.tsx` | 部分 |
| C-14 | 发送时带上当前模式、模型、附件、图片 | 模式/附件有；模型走全局设置，不是会话级 | `sessionActions.ts`、`config.ts` | 部分 |

---

## 4. `@` 上下文引用

| ID | Cursor | T-Nexus 现状 | 证据 | 状态 |
| :--- | :--- | :--- | :--- | :--- |
| A-01 | `@` 弹出分组菜单，方向键选择，Enter 确认 | 已按上下文/文件夹/文档/文件分组，有方向键与 Enter；菜单项上限仍受建议列表限制 | `contextBridge.ts`、`Composer.tsx`、`ContextChips.tsx` | 部分（待验收） |
| A-02 | `@Files` 模糊搜全库，结果可继续输入过滤 | `findFiles('**/*')` 最多 400 个，再本地 includes | `findWorkspaceFiles` | 部分 |
| A-03 | `@Folders`，输入 `/` 可展开子目录 | 只列出已扫到文件的父目录；不能展开子树 | `findWorkspaceFiles` | 部分 |
| A-04 | `@Code` 直接引用符号（函数/类），可跨文件搜符号 | 只有 `@symbols`：当前活动文件 LSP 大纲，最多 40 条 | `symbolContext.ts` | 部分 |
| A-05 | `@Docs`：内置文档库 + 用户添加 URL，Composer 内可 Add new doc | 必须先跑命令抓 URL；HTML 剥标签缓存；无内置文档库；菜单不能直接 Add | `docsStore.ts` | 部分 |
| A-06 | `@Web`：把网页/检索结果拉进对话，可跟 URL | 无 `@web` 提及；Agent 可调 DuckDuckGo HTML 搜索 | `BUILTIN_MENTIONS`、`tools/web.rs` | 部分 |
| A-07 | `@Git`：diff、commit、branch、PR 状态 | 仅 `status --short` + staged/unstaged diff；必须从菜单点选才生效 | `gitBridge.ts`、`Composer.tsx` | 部分 |
| A-08 | `@Terminal` / `@Terminals`：终端选择与输出 | 最近最多 12 条命令+退出码，不含完整输出 | `terminalHistory.ts` | 部分 |
| A-09 | `@Lint` / Problems：可选当前文件或工作区 | `@diagnostics` 工作区最多 25 条 Error/Warning | `collectWorkspaceDiagnostics` | 部分 |
| A-10 | `@Past Chats` 引用历史会话 | 无 | `ContextAttachment.kind` 无 past chat | 缺失 |
| A-11 | `@Cursor Rules` | 有 `@rules`，但 `collectRulesSummary` 不加载 `.t-nexus/rules` 与 `.cursor/rules` 目录全量，只读少数固定文件 | `symbolContext.ts` vs `rules.rs` | 部分 |
| A-12 | `@Notepads` | `@notepad:<name>` 可用 | `symbolContext.ts` | 部分（无 Composer 内新建/管理） |
| A-13 | `@Browser` / 浏览器标签上下文 | 无 | 无浏览器集成 | 缺失 |
| A-14 | `@Definitions`、最近改动、提交、PR、commit | 无 | 无 | 缺失 |
| A-15 | 手打 `@file` / `@git` 文本也会解析为引用 | 必须点菜单变成 chip；留在输入框里的 `@git` 只是普通文本 | `Composer.tsx` `handlePickFile` | 行为不一致 |
| A-16 | 芯片可点击打开文件/定位行号 | 芯片不可点；`editor/openFile` 已有但 UI 未接 | `ContextChips.tsx`、`utilityMessages.ts` | 缺失 |
| A-17 | 自动附带当前文件、选区、打开标签、光标 | 注入路径、光标行、最多 8 个打开标签；**不注入当前文件内容**，也 **不读未保存 buffer** | `collectActiveIdeState`、`readWorkspaceFileSafe` | 部分 |
| A-18 | 选中代码 `Cmd+L` 带路径行号；可连续追加 | 有 snippet 芯片；`Cmd+Shift+L` 绑定的仍是 `openChat`，追加依赖再次选区 | `package.json`、`captureActiveSelection` | 部分 |
| A-19 | 引用 Notebook / Jupyter 单元格 | 无 | 无 | 缺失 |
| A-20 | 引用 PDF / 设计稿 | 无 | 无 | 缺失 |
| A-21 | `@` 菜单展示文件图标与路径层级 | 纯文本 `@path` | `MentionMenu` | 部分 |
| A-22 | 大文件截断并标明 | 附件文件最多 16k 字符截断 | `readWorkspaceFileSafe` | 部分 |

---

## 5. 消息流、Markdown、工具可视化

| ID | Cursor | T-Nexus 现状 | 证据 | 状态 |
| :--- | :--- | :--- | :--- | :--- |
| U-01 | 流式输出最终回答 | Chat/Agent 都有 text delta | `sessionEvents.ts` | 已对齐（基础） |
| U-02 | Thinking 可折叠，显示耗时 | 完成后显示 `思考 2s` / `Thought 2s`，默认可折叠 | `ThinkingBlock.tsx` | 部分（待验收） |
| U-03 | 工具调用显示可读摘要（Read / Grep / Edit / Run） | 行内 `Read path` / `Editing path`，可展开输出 | `ToolCards.tsx`、`toolSummary.ts` | 部分（待验收） |
| U-04 | 终端/工具输出实时流到聊天 | 已接 `tool_output_delta` | `messageTimeline.ts`、`ToolCards` | 部分（待验收） |
| U-05 | 工具卡片可展开、复制输出、点文件跳转 | 可展开、可复制；有路径时可点开文件 | `ToolCards.tsx` | 部分（待验收） |
| U-06 | Markdown：标题列表表格代码块 | 会话正文改用 CommonMark + GFM（`react-markdown` + `remark-gfm`）；样式仍按 h1 22/28、h2 19/26、h3 17/24，段落/列表间距 12px，真实 ul/ol，表格，围栏代码卡 | `MarkdownBody.tsx`、`markdown.css` | 部分（待验收） |
| U-07 | 斜体、链接、引用、有序列表、任务列表、分隔线、图片、脚注 | GFM 渲染强调、链接、引用、有序/任务列表、分隔线、图片、删除线、脚注 | `MarkdownBody.tsx` | 部分（待验收） |
| U-08 | 代码块语法高亮接近编辑器质量 | 简化关键字/字符串/注释 | `codeHighlight.tsx` | 部分 |
| U-09 | 代码块 Copy / Apply / 在终端运行 | 悬停显示复制/应用/运行，文案走 i18n | `MarkdownBody.tsx` | 部分（待验收） |
| U-10 | Apply 按目标文件做智能合并，不是往当前光标插入 | `applyCodeToActiveEditor` 替换当前选区或插入光标 | `symbolContext.ts` | 行为不一致 |
| U-11 | 回答中的 `file:line`、路径可点击打开 | `file:line` 可点 | `markdownFileLinks.ts`、`MarkdownBody.tsx` | 部分（待验收） |
| U-12 | 引用/来源标注（代码检索、网页） | Chat 检索结果不在 UI 展示来源 | `handlers/chat.rs` | 缺失 |
| U-13 | 消息悬停：复制、编辑、重试、分叉、反馈 | 悬停显示编辑/重试/分叉/复制；无点赞点踩 | `MessageItem.tsx` | 部分 |
| U-14 | 编辑历史用户消息后从该点重跑，并处理后续文件改动 | 会截断后续消息重发；**不回滚该点之后的磁盘修改** | `editAndResendMessage` | 部分 |
| U-15 | Retry 可换模型再生成 | Retry 用当前模型，不提供换模型 | `retryAssistantMessage` | 部分 |
| U-16 | 错误可重试，展示供应商原始错误 | 只显示 `Error: ...` | `MessageItem.tsx` | 部分 |
| U-17 | 生成中显示当前步骤（正在读文件/改文件/跑命令） | 无步骤条文案，只有 streaming `...` 或工具卡 | `MessageBody` | 部分 |
| U-18 | 用户消息里的附件芯片可回看 | 消息上有芯片和图片 | `MessageAttachments` | 部分（芯片不可点） |
| U-19 | 中英界面完整覆盖 | 思考、代码块、发送/停止、@ 分组已走 i18n | `i18n.tsx` | 部分（待验收） |
| U-20 | 对话内搜索 `Cmd+F` | 有对话内查找条 | `App.tsx` | 部分（待验收） |
| U-21 | 自动滚到底；用户上翻后暂停跟随 | 距底部 48px 内才跟随 | `App.tsx` | 部分（待验收） |
| U-22 | 导出 Markdown / 分享链接 | 仅复制 Markdown 到剪贴板 | `sessionActions.ts` | 部分 |
| U-23 | 多轮把上一轮 tool call/result 送回模型 | 下一轮只序列化 `role + content (+ images)`，**丢掉 tool 轨迹** | `sessionActions.ts` `dispatchPrompt` | 缺失 |

---

## 6. 会话、标签、历史、压缩

| ID | Cursor | T-Nexus 现状 | 证据 | 状态 |
| :--- | :--- | :--- | :--- | :--- |
| S-01 | 多标签并行对话，后台继续跑 | 有多标签；切走后事件会写回对应 tab | `useChatTabs.ts`、`sessionEvents.ts` | 部分 |
| S-02 | 标签显示运行中状态、未读、可拖拽排序 | 仅 busy 小圆点；不能拖拽 | `Header.tsx` | 部分 |
| S-03 | 重载窗口后恢复打开的标签 | 标签只在内存；历史会话可再打开 | `useNexusSession.ts`、`sessionStore.ts` | 缺失 |
| S-04 | 历史可搜索标题和正文 | 只按 title `includes` | `SessionDrawer.tsx` | 部分 |
| S-05 | 历史可重命名、置顶、按项目分组 | 只有打开/删除 | `SessionDrawer.tsx` | 缺失 |
| S-06 | 历史数量足够日常使用 | 最多 30 条，存在 `workspaceState` | `sessionStore.ts` | 部分 |
| S-07 | 生成过程中也持久化，崩溃可恢复 | `busy` 时不保存 | `useAutoSaveSession` | 缺失 |
| S-08 | Side chat / `/side` `/btw`：旁路提问不打断主线 | 无 | 无 | 缺失 |
| S-09 | `/summarize` 或自动压缩，由模型写摘要 | Compact 把旧消息截成每条 180 字 bullet，不是模型摘要 | `buildCompactedMessages` | 行为不一致 |
| S-10 | 接近窗口上限自动 compact | Agent 侧已有模型摘要自动压缩（`auto_compact_history`），保留最近完整工具回合，超预算才用 head+tail 本地兜底 | `context_budget.rs` | 已对齐（基础） |
| S-11 | 上下文条显示已用百分比 | 只有 `~N tok · ~$` | `Composer.tsx` | 部分 |
| S-12 | 会话级模型与模式被记住 | 会话保存 mode + messages；模型是全局设置 | `SavedSession`、`config.ts` | 部分 |
| S-13 | 导出、复制整段对话 | 有 Export Markdown | `Header.tsx` | 部分 |
| S-14 | 跨设备同步会话 | 本地-only | 产品定位 | 非目标 |
| S-15 | 工具结果精确配对、重复只读调用与空结果保护 | 结果按 `tool_call_id` 回填（并行批次不再丢失）；`loop_guard.rs` 对重复只读调用加提示并在连续 6 步相同只读步骤时中止；历史序列化跳过未完成工具轨迹 | `messageTimeline.ts`、`sessionActions.ts`、`loop_guard.rs` | 已对齐（基础） |

---

## 7. 队列、中途插话、停止

| ID | Cursor | T-Nexus 现状 | 证据 | 状态 |
| :--- | :--- | :--- | :--- | :--- |
| Q-01 | 运行中 Enter 入队，结束后按序执行 | 有 Queue | `usePromptQueue` | 部分 |
| Q-02 | 队列可单条删除 | 有 | `QueuedStrip` | 已对齐（基础） |
| Q-03 | 队列可拖拽重排 | 无 | `QueuedStrip` | 缺失 |
| Q-04 | 队列项可编辑 | 无 | 无 | 缺失 |
| Q-05 | 入队保留附件/图片/模式 | 只存纯文本；附件仍留在 Composer，下一轮才可能带上 | `sendOrQueue` | 行为不一致 |
| Q-06 | `Cmd+Enter` 立即发送 / 插话 | 无 | `onKeyDown` 只处理 Enter | 缺失 |
| Q-07 | Send now / 连按 Enter：在下一个 tool 边界把 follow-up 注入当前轮 | 无 steer；只能等当前轮结束 | `runner.rs` 无 follow-up 注入 | 缺失 |
| Q-08 | Stop 立即取消生成、工具和待审批 | 有 `request/cancel`；审批等待可被 cancel | `cancel.rs`、`approval.rs` | 部分 |
| Q-09 | Stop 后保留已生成文本和已执行工具 | 取决于 cancel 路径；需按会话验收 | `sessionEvents.ts` | 部分 |
| Q-10 | 新开标签会不会误清其他会话队列 | 切 tab / 新 tab 会 `clearQueue` | `useChatTabs.ts` | 行为不一致 |

---

## 8. Diff 审阅、Apply、Checkpoint

| ID | Cursor | T-Nexus 现状 | 证据 | 状态 |
| :--- | :--- | :--- | :--- | :--- |
| R-01 | Agent 改文件后出现待审列表 | Review Bar 按 checkpoint 列出 | `ReviewBar.tsx` | 部分 |
| R-02 | 按文件 Accept / Reject | 只有 Undo（整 checkpoint 回滚）和 Keep All | `ReviewBar.tsx` | 缺失 |
| R-03 | Keep All / Accept all 真正确认审阅状态并持久化 | Keep All 只把 id 放进内存 Set，刷新即丢；文件早已写盘 | `App.tsx` `useReviewItems` | 行为不一致 |
| R-04 | 点击文件打开 Diff，编辑器内红绿对照 | 打开 VS Code 左右分栏 Diff Tab，不是内联 hunk | `checkpointDiff.ts` | 部分 |
| R-05 | 按 hunk 接受/拒绝 | 无 | 无 hunk UI | 缺失 |
| R-06 | 同一文件多次修改合并成一条文件审阅 | 每次 edit/write 一个 checkpoint，列表按次出现 | `fs.rs` | 行为不一致 |
| R-07 | 新建文件、删除文件也进入审阅 | 无 `delete_file`；write 新建会进 checkpoint | `tools/mod.rs` | 部分 |
| R-08 | Checkpoint 在时间线可预览再恢复 | 消息上有 Rollback 按钮；`checkpoint/list` 未接到 UI | `PROTOCOL.md`、`MessageItem.tsx` | 部分 |
| R-09 | 恢复 Checkpoint **只回滚文件，不删对话** | 回滚后把该消息之后的聊天裁掉 | `markCheckpointRestored` | 行为不一致 |
| R-10 | 恢复前可预览该时间点文件 | 只能看 before↔after Diff，不能预览历史快照树 | `checkpointDiff.ts` | 部分 |
| R-11 | 用户消息上的 Restore Checkpoint | 恢复入口在 assistant checkpoint 行和 Review Bar | `MessageItem.tsx` | 部分 |
| R-12 | Agent 改完自动打开变更文件 | 不自动打开 | 无 | 缺失 |
| R-13 | 聊天代码块 Apply 走 Fast Apply | 光标插入 | `applyCodeToActiveEditor` | 行为不一致 |
| R-14 | Instant Apply / 专用 Apply 模型 | 无独立 Apply 模型与 apply RPC | 协议无 apply | 缺失 |
| R-15 | Agent 完成后 Find Issues / Review 本轮 diff | 无自动复审；只有 SCM 面板手动 AI Review | `gitBridge.ts` | 缺失 |

---

## 9. Agent 工具与执行闭环

Cursor Agent 工具面（官方概述）：搜索文件/文件夹、读文件（含图片）、编辑、终端、Web、Fetch Rules、Browser、图像生成、Ask questions。另有 Todo、子代理、MCP。

| ID | Cursor | T-Nexus 现状 | 证据 | 状态 |
| :--- | :--- | :--- | :--- | :--- |
| T-01 | 按文件名搜索 / glob | 无 glob 工具；`@` 菜单不是 Agent 工具 | `tools/mod.rs` | 缺失 |
| T-02 | list_dir | 有，最多 200 项 | `explore.rs` | 部分 |
| T-03 | grep / 正则 / ripgrep 级搜索 | `grep_search` 是子串匹配，最多 60 条，无 regex、无 glob 过滤 | `explore.rs` | 部分 |
| T-04 | 语义/代码库搜索 | Tantivy BM25 + 本地 256 维哈希向量 RRF；可选 embedding API | `hybrid.rs`、`system.rs` | 部分 |
| T-05 | read_file 支持行范围、大文件、图片、notebook | 有行范围；整文件 `read_to_string`；无图片/notebook | `fs.rs` | 部分 |
| T-06 | 读未保存编辑器内容 | Agent 只读磁盘 | `fs.rs` | 缺失 |
| T-07 | 精确编辑 / patch / 多 hunk | 单次 search/replace，三档模糊匹配 | `core-edit`、`edit_file` | 部分 |
| T-08 | write_file 新建覆盖 | 有 | `fs.rs` | 部分 |
| T-09 | delete / rename / move 文件 | 无 | `tools/mod.rs` | 缺失 |
| T-10 | Agent 主动读 linter | 仅改文件后被动 `diagnostics_requested` | `tool_loop.rs` | 部分 |
| T-11 | 诊断回传后继续修到干净 | 有闭环提示；诊断最多 15 条 | `contextBridge.ts` | 部分 |
| T-12 | Web search | DuckDuckGo HTML，最多 6 条 | `web.rs` | 部分 |
| T-13 | Fetch URL / 打开指定网页 | 无 `web_fetch` | `tools/mod.rs` | 缺失 |
| T-14 | Fetch Rules：按需取规则 | 规则一次性塞进 system prompt，上限 12KB，无 fetch_rules 工具 | `rules.rs` | 行为不一致 |
| T-15 | 终端命令执行 | `run_command` 一次性子进程 | `core-pty` | 部分 |
| T-16 | 实时输出、可取消、超时 | 可取消；超时 clamp 1–300s，默认 60s；输出截断 16k | `core-pty`、`run_command` schema | 部分 |
| T-17 | 后台长驻命令（dev server）与 Await | 无后台 job / await 工具 | `tools/mod.rs` | 缺失 |
| T-18 | 向运行中进程继续输入 | 只能启动时一次性 `stdin_input` | `run_command` schema | 部分 |
| T-19 | 使用用户默认终端配置/集成终端 | daemon 自己 spawn shell，不进 VS Code 终端 | `core-pty` | 行为不一致 |
| T-20 | 检测 localhost 端口并提示打开 | PTY 有端口检测，聊天 UI 未展示打开入口 | `core-pty`、`MessageItem.tsx` | 部分 |
| T-21 | 命令审批：Run / Skip / Allowlist | 仅 Run / Reject；高危名单写死 | `approval.rs`、`MessageItem.tsx` | 部分 |
| T-22 | Auto-run / YOLO + 可配置允许/拒绝列表 | 有 Auto 开关 + 内置高危名单；无用户 allow/deny 配置页 | `settingsHtml.ts`、`approval.rs` | 部分 |
| T-23 | 沙箱执行 / 网络限制 | 无 sandbox；命令在工作区直接跑 | `core-pty` | 缺失 |
| T-24 | 文件写入前按策略询问（非 YOLO） | 写文件不询问 | `tool_loop.rs` | 缺失 |
| T-25 | MCP 工具调用审批 | MCP 直接执行 | `tool_loop.rs` | 缺失 |
| T-26 | Ask questions：多选/表单，等待时可继续干活 | 无 AskQuestion 工具或 UI | 无 | 缺失 |
| T-27 | Todo 列表工具 + 聊天内任务清单 UI | 无 | 无 | 缺失 |
| T-28 | Browser 工具：导航、点击、截图、读 console | 无 | 无 | 缺失 |
| T-29 | 图像生成并插入项目/聊天 | 无 | 无 | 缺失 |
| T-30 | 同一轮并行多个 tool | 只读工具通过 `run_readonly_parallel` 并行执行，`tool_call_id` 一一对应回填 | `tool_parallel.rs`、`tool_loop.rs` | 已对齐（基础） |
| T-31 | 子代理：Explore / Shell / Browser 等，UI 可见进度 | `delegate_subagent` 支持 explore/shell/edit（最多 20 步），UI 按 worker 名称实时展示步骤；同一轮多个子代理并发（上限 4） | `subagent.rs`、`subagent_pool.rs`、`messageTimeline.ts` | 部分（自定义子代理/Browser 未做） |
| T-32 | 子代理可写文件、跑命令（按类型） | `kind=edit` 可 write/edit/multi_edit（带 checkpoint），`kind=shell` 可 run_command | `subagent.rs` | 已对齐（基础） |
| T-33 | Agent 读取图片文件 | 见 C-06 | `fs.rs` | 缺失 |
| T-34 | 工作区沙箱：禁 `..`、敏感文件 | 有 `resolve_safe_path` 与默认敏感名单 | `sandbox.rs` | 部分（见第 17 章 ignore） |
| T-35 | 禁止改 `.git/` | 默认阻断 `.git/` | `sandbox.rs` | 已对齐（基础） |
| T-36 | 每次写盘前 checkpoint | edit/write 有 | `fs.rs` | 已对齐（基础） |
| T-37 | 多根路径路由 | 有 `<folder>/rel` | `sandbox.rs` | 部分 |
| T-38 | Plan 模式禁用写工具和 MCP | Plan 不连接 MCP，只给只读内置工具 | `runner.rs` `prepare_tools` | 部分 |
| T-39 | 工具 schema 对模型足够清晰（含示例） | schema 较简 | `tools/mod.rs` | 部分 |
| T-40 | 流式展示 tool 参数生成过程 | 等完整 tool_call 事件才显示 | `stream_tools.rs`、`sessionEvents.ts` | 部分 |

---

## 10. 终端 AI

| ID | Cursor | T-Nexus 现状 | 证据 | 状态 |
| :--- | :--- | :--- | :--- | :--- |
| P-01 | 终端内 `Cmd+K` 内联生成命令 | `InputBox` + 通知进度 + QuickPick | `terminalAi.ts` | 部分 |
| P-02 | 生成后可 Run / Insert / Cancel | 有 | `terminalAi.ts` | 部分 |
| P-03 | 终端选中输出 Add to Chat | 无 | 无菜单 | 缺失 |
| P-04 | 失败命令一键 Fix | 有 `t-nexus.fixTerminalError`，依赖 shell integration 历史 | `extension.ts`、`terminalHistory.ts` | 部分 |
| P-05 | Agent 命令出现在集成终端，用户可接管 | 命令在 daemon 子进程，不在用户终端 | `core-pty` | 行为不一致 |
| P-06 | 终端调试：根据输出继续修 | 无专门闭环 | 无 | 缺失 |

---

## 11. Cmd+K 内联编辑

| ID | Cursor | T-Nexus 现状 | 证据 | 状态 |
| :--- | :--- | :--- | :--- | :--- |
| K-01 | 选区旁出现内联输入条，而不是系统 InputBox | `showInputBox` | `inlineEdit.ts` | 行为不一致 |
| K-02 | 空选区在光标处生成 | 有 | `executeInlineEdit` | 部分 |
| K-03 | 空文件可生成整文件 | 取决于模型；上下文只取前后 40 行 | `requestReplacement` | 部分 |
| K-04 | 生成过程流式出现在编辑器 | 等完整 RPC 返回再一次性替换 | `inline.rs` `chat_with_tools` 非流式等待 | 缺失 |
| K-05 | 红绿 Diff 预览后 Accept / Reject | 先写入，再用绿色整行装饰 + CodeLens | `InlineHunkReviewManager` | 部分 |
| K-06 | Follow-up 连续改 | 有 Follow-up，但仍是 InputBox | `followUpInlineHunk` | 部分 |
| K-07 | `Opt+Enter` 只提问不改代码 | 无 | `inlineEdit.ts` | 缺失 |
| K-08 | `Cmd+K` 生成可取消 | progress `cancellable: false` | `requestReplacement` | 缺失 |
| K-09 | 多光标 / 多选区 | 只处理主 selection | `executeInlineEdit` | 缺失 |
| K-10 | 终端 Cmd+K 与编辑器 Cmd+K 体验一致 | 两端都是 InputBox | `inlineEdit.ts`、`terminalAi.ts` | 部分 |
| K-11 | 失败时保留原文并给出错误 | 需按失败路径验收；当前无独立错误装饰 | `inlineEdit.ts` | 部分 |

---

## 12. Tab 补全与 Next Edit

| ID | Cursor Tab | T-Nexus 现状 | 证据 | 状态 |
| :--- | :--- | :--- | :--- | :--- |
| B-01 | 默认开启，状态栏可关/休眠 | 默认 `tnexus.completion.enabled: false` | `package.json` | 行为不一致 |
| B-02 | Ghost text 多行补全 | 有 InlineCompletion，插入光标处 | `inlineCompletion.ts` | 部分 |
| B-03 | 修改型建议用 diff popup，而非只插入 | 只有插入型 ghost text | `InlineCompletionItem` range 为零宽 | 缺失 |
| B-04 | `Tab` 接受，`Esc` 拒绝 | 依赖 VS Code 默认 InlineCompletion 键位 | 未定制 | 部分 |
| B-05 | `Cmd+→` 按词部分接受 | 无 | 无 | 缺失 |
| B-06 | 接受后跳到文件内下一处修改 | 无 jump-in-file | 无 | 缺失 |
| B-07 | 跨文件下一处修改（portal） | 无 | 无 | 缺失 |
| B-08 | 根据最近编辑预测改写 | 把最近 5 条编辑拼进 prefix；质量未达 Tab | `nextEdit.ts`、`inlineCompletion.ts` | 部分 |
| B-09 | 结合 linter 错误做下一步 | 补全请求不含 diagnostics | `inline.rs` | 缺失 |
| B-10 | 自动补 import | 接受后触发 `source.addMissingImports` | `nextEdit.ts` | 部分 |
| B-11 | 独立快模型、低延迟 | 有 `completion.model`、250ms 防抖、64 条缓存 | `config.ts`、`inlineCompletion.ts` | 部分 |
| B-12 | 流式/可取消补全 | RPC 等完整结果；过期请求靠 ticket 丢弃 | `inline.rs` | 部分 |
| B-13 | Next Edit 在打字过程中自动出现 | 需手动命令 `t-nexus.nextEditPredict`，再用对话框确认 | `nextEdit.ts` | 行为不一致 |
| B-14 | 可按语言关闭 Tab（如 md/json） | 无 | 无 | 缺失 |
| B-15 | Tab 状态栏菜单：全局开关、snooze、设置 | 无 | 无 status bar | 缺失 |

---

## 13. 索引与检索

| ID | Cursor | T-Nexus 现状 | 证据 | 状态 |
| :--- | :--- | :--- | :--- | :--- |
| I-01 | 打开工作区自动索引 | 启动时对每个 root `index/build` | `extension.ts` | 部分 |
| I-02 | 文件保存/创建/删除/重命名后增量更新 | 只监听 `onDidSaveTextDocument`，防抖 1.5s；无 create/delete/rename watcher | `setupAutoIndexing`、`extension.ts` | 部分 |
| I-03 | 索引进度可见、可暂停/重建 | 设置页可 Rebuild；聊天 UI 不显示进度 | `settingsHtml.ts`、`App.tsx` | 部分 |
| I-04 | 语义 embedding 索引（Cursor 云端/专用模型） | 本地哈希向量；可选 OpenAI/Ollama embeddings 重排 | `hybrid.rs`、`embeddings.rs` | 部分 |
| I-05 | `.gitignore` + `.cursorignore` + 全局 ignore | 索引尊重 gitignore + `.t-nexusignore`；**不读 `.cursorignore`** | `core-index/src/lib.rs` | 部分 |
| I-06 | 大文件、二进制、生成目录跳过 | 512KB 上限、扩展名白名单、常见目录排除 | `chunker.rs` | 部分 |
| I-07 | AST/符号感知分块 | 有括号/缩进 chunker，不是 tree-sitter | `ast_chunker.rs` | 部分 |
| I-08 | 多根分别索引 | 启动按 folder 建索引；搜索会扫各 root | `extension.ts`、`system.rs` | 部分 |
| I-09 | 远程 SSH / WSL / Dev Container 内索引 | daemon 跑在本机扩展进程侧；远程场景未验收 | 架构为本地 stdio daemon | 缺失 |
| I-10 | 索引内容对用户可解释（为何引用这段） | Chat 不在 UI 展示命中来源 | `handlers/chat.rs` | 缺失 |
| I-11 | `@Codebase` 作为提及，而不是 Chat 专用 checkbox | Chat 用 checkbox；Agent 靠工具自己搜 | `Composer.tsx` | 行为不一致 |
| I-12 | 隐私：索引默认本地 | 索引在 `~/.t-nexus/workspaces/` | `core-index` | 已对齐（基础） |

---

## 14. Rules、Memories、Skills、Hooks、Commands、Notepads

| ID | Cursor | T-Nexus 现状 | 证据 | 状态 |
| :--- | :--- | :--- | :--- | :--- |
| G-01 | User Rules + Project Rules | 有全局 `~/.t-nexus/rules` 与项目 rules | `rules.rs` | 部分 |
| G-02 | `AGENTS.md` / 嵌套目录 AGENTS.md | 只读工作区根 `AGENTS.md`、`CLAUDE.md` | `rules.rs` | 部分 |
| G-03 | `.cursor/rules/*.mdc` 的 frontmatter：`alwaysApply` / `globs` / description | 整文件当纯文本注入，不解析 frontmatter | `rules.rs` | 缺失 |
| G-04 | 规则类型：Always / Auto Attached / Agent Requested / Manual | 全部 always 注入直到 12KB 截断 | `MAX_RULES_BYTES` | 行为不一致 |
| G-05 | 子目录规则递归加载 | `collect_dir_rules` 只读一层 | `rules.rs` | 缺失 |
| G-06 | 规则设置页：创建、启用、预览、按类型过滤 | 只能打开全局规则文件编辑 | `settingsHtml.ts` | 部分 |
| G-07 | Team Rules | 无团队后端 | 产品定位 | 非目标 |
| G-08 | Memories 自动从对话提取，设置里可管理 | 手改 `memories.md`；不会自动写入 | `settingsPanel.ts`、`rules.rs` | 部分 |
| G-09 | Skills：`.cursor/skills`、`.agents/skills`、`.claude/skills`、`.codex/skills`，含 SKILL.md | 完全没有 | 全仓库无 skills loader | 缺失 |
| G-10 | `/skill-name` 手动调用；Agent 自动选用 | 无 | 无 | 缺失 |
| G-11 | Skills 可固定为 pill / Custom Mode | 无 | 无 | 缺失 |
| G-12 | Hooks：`hooks.json` 在 session/tool/shell 等生命周期执行 | 无 | 无 | 缺失 |
| G-13 | Slash commands：`/review` `/test` `/fix` `/explain` `/commit` `/pr` `/summarize` `/goal` `/loop` `/deslop` 等 | 内置仅 review/test/fix/explain；无 commit/pr/summarize/goal | `slashCommands.ts` | 部分 |
| G-14 | 项目命令目录 `.cursor/commands/*.md` | 读取 `.t-nexus/commands`，不读 `.cursor/commands` | `slashCommands.ts` | 部分 |
| G-15 | 自定义命令支持参数/占位 | 整文件当 prompt 模板填进输入框 | `handlePickSlash` | 部分 |
| G-16 | Notepads 全局复用 | `~/.t-nexus/notepads` | `symbolContext.ts` | 部分 |
| G-17 | 从 Cursor 迁移 rules/MCP/skills/hooks/commands/chats | 只合并 `mcp.json` 和 `rules/`，`.mdc` 改名为 `.md` | `migrateFromCursorCommand` | 部分 |
| G-18 | `.cursorrules` 旧文件兼容 | 不读取 `.cursorrules` | `rules.rs` | 缺失 |

---

## 15. MCP

| ID | Cursor | T-Nexus 现状 | 证据 | 状态 |
| :--- | :--- | :--- | :--- | :--- |
| X-01 | 项目 `.cursor/mcp.json` + 全局 MCP | `~/.t-nexus/mcp.json` + 可选 `<workspace>/.t-nexus/mcp.json`；不读 `.cursor/mcp.json`（迁移命令除外） | `mcp/config.rs` | 部分 |
| X-02 | stdio MCP | 有 | `mcp/client.rs` | 部分 |
| X-03 | HTTP / SSE / Streamable HTTP | 有 HTTP 客户端 | `http_client.rs` | 部分 |
| X-04 | OAuth 登录流 | 仅自定义 Headers / Bearer，无浏览器 OAuth | `http_client.rs`、设置页 | 缺失 |
| X-05 | Tools | Agent 可调用已发现 tools | `mcp/mod.rs` | 部分 |
| X-06 | Resources 列出并读取 | HTTP 连接时 `list_resources` 结果丢弃；Agent 无 resource 工具；stdio 客户端未见 resource 暴露 | `mcp/mod.rs` `attach_server` | 缺失 |
| X-07 | Prompts | 注释写了 `prompts/list`，HTTP 客户端没有对应方法，Agent/UI 也未接入 | `http_client.rs` | 缺失 |
| X-08 | Roots / Elicitation / MCP Apps | 无 | 无 | 缺失 |
| X-09 | 设置页启停、重连、看工具列表、看日志 | 可 Probe、看 online/tool_count、打开 mcp.json；不能逐个启停重连 | `settingsHtml.ts` | 部分 |
| X-10 | 单工具开关与调用审批 | 无 | 无 | 缺失 |
| X-11 | MCP 安装深链 / Marketplace | 无 | 无 | 缺失 |
| X-12 | 每次 Agent 运行重新拉起 MCP | `connect_workspace` 在每次 run 连接 | `runner.rs` | 部分（无常驻连接/会话复用验收） |
| X-13 | 工具名冲突与服务器名前缀 | 有 `mcp__server__tool` | `qualify_tool_name` | 已对齐（基础） |

---

## 16. 模型、供应商、设置

| ID | Cursor | T-Nexus 现状 | 证据 | 状态 |
| :--- | :--- | :--- | :--- | :--- |
| D-01 | 官方托管模型 + Auto 路由 | BYOK；无 Auto 任务路由 | `config.ts` | 缺失 |
| D-02 | 主模型失败 fallback | 仅 `stream_chat_with_tools_cancellable` 的 OpenAI 兼容路径会切 fallback；Chat 流式、Cmd+K/Tab、Anthropic 路径都不切 | `core-llm/src/lib.rs`、`anthropic.rs` | 部分 |
| D-03 | OpenAI / Anthropic / Gemini / 本地 | Anthropic 原生；Gemini 走 OpenAI 兼容 URL；无 Gemini 原生 API | `settingsHtml.ts` PRESETS、`core-llm` | 部分 |
| D-04 | Azure / Bedrock / Vertex / 自定义网关 | 任意 OpenAI 兼容 base URL 可填，无专用配置向导 | `llm.baseUrl` | 部分 |
| D-05 | 每功能独立模型：Chat / Agent / Tab / Apply / Review | 仅 completion 可单独指定模型 | `getCompletionLlmConfig` | 部分 |
| D-06 | Max Mode / 长上下文 / thinking budget / reasoning effort | 无这些请求参数；Anthropic payload 未开 thinking | `LlmConfig`、`anthropic.rs` | 缺失 |
| D-07 | 模型参数：temperature、max tokens | OpenAI 请求未暴露；Anthropic 写死 max_tokens 8192 | `openai_payload.rs`、`anthropic.rs` | 缺失 |
| D-08 | API Key 安全存储（Secret Storage） | Key 存在 VS Code 配置 `tnexus.llm.apiKey` | `package.json`、`config.ts` | 行为不一致 |
| D-09 | 设置页连通性测试 | 旧路线图写了连通性测试，当前 settings HTML 无 Test 按钮 | `settingsHtml.ts` | 缺失 |
| D-10 | 自定义请求头 | 协议和 config 支持；图形设置页没有字段 | `package.json`、`settingsHtml.ts` | 部分 |
| D-11 | HTTP/SOCKS 代理 | 有 `proxyUrl` | `settingsHtml.ts` | 部分 |
| D-12 | 模型列表启用/禁用、排序 | 逗号分隔预设 | `settingsHtml.ts` | 部分 |
| D-13 | Cursor Settings 独立中心（模型、Tab、MCP、Rules、Privacy、Indexing） | 有简化 Webview 设置页 | `settingsPanel.ts` | 部分 |
| D-14 | Privacy Mode 开关 | 路线图声称有；设置页与代码检索无 Privacy 配置 | `settingsHtml.ts` | 缺失 |
| D-15 | 发送前密钥脱敏 | 有常见前缀与 PEM 脱敏 | `redact.rs` | 部分 |
| D-16 | 用量仪表盘、按模型/功能拆分 | 无 | 无 | 缺失 |
| D-17 | 网络诊断、请求日志给用户看 | daemon 日志在 Output Channel | `daemonClient.ts` | 部分 |
| D-18 | mock 模式在未配置 API 时明确提示去设置 | mock 会返回固定说明文本 | `handlers/chat.rs` | 部分 |
| D-19 | Chat/Cmd+K/Tab 与 Agent 共用同一套 provider 能力（含图片、thinking） | Cmd+K/Tab 走非流式 `chat_with_tools` 且 tools 为空；thinking 不展示 | `handlers/inline.rs` | 部分 |

---

## 17. 隐私、忽略与安全

| ID | Cursor | T-Nexus 现状 | 证据 | 状态 |
| :--- | :--- | :--- | :--- | :--- |
| V-01 | Privacy Mode：不训练、有限存储 | 本地 BYOK；无 Privacy Mode 开关与供应商协议约束 UI | 无 privacy 配置 | 缺失 |
| V-02 | `.cursorignore` 阻止进入索引和上下文 | 无 `.cursorignore`；用 `.t-nexusignore` | `sandbox.rs`、`core-index` | 行为不一致 |
| V-03 | `.cursorindexingignore` | 无 | 无 | 缺失 |
| V-04 | 全局 ignore 列表设置 | 无 UI | 设置页无 ignore 编辑 | 缺失 |
| V-05 | 默认同步阻止密钥文件 | 有 `.env*`、pem/key、id_rsa 等 | `sandbox.rs` | 部分 |
| V-06 | Agent 改 ignore 文件本身的保护 | 未见专门保护 `.t-nexusignore` | `sandbox.rs` | 部分 |
| V-07 | 命令执行隔离/沙箱 | 无 | `core-pty` | 缺失 |
| V-08 | 密钥不进日志 | 需专项审计；daemon 会把 stderr 转到 Output | `daemonClient.ts` | 部分 |
| V-09 | 企业强制 Privacy / MCP allowlist / 模型 allowlist | 无 | 无 | 非目标 |

---

## 18. Git、Review、合并冲突

| ID | Cursor | T-Nexus 现状 | 证据 | 状态 |
| :--- | :--- | :--- | :--- | :--- |
| H-01 | SCM 里生成 commit message | 有 sparkle 命令，只生成一行 subject | `gitBridge.ts` | 部分 |
| H-02 | `/commit` `/pr` 生成说明并开 PR | 无 `/pr`；不能创建 PR | `slashCommands.ts` | 缺失 |
| H-03 | Agent 可按用户要求 commit / 开 PR | 只能靠 `run_command` 自己跑 git；无专用 Git 工具与审批策略 | `tools/mod.rs` | 部分 |
| H-04 | Find Issues 审查 Agent 本轮 diff | 无 | 见 R-15 | 缺失 |
| H-05 | Bugbot PR 审查、行内评论、Autofix、Fix All | SCM 按钮把整份 diff 交给模型，结果丢进临时 Markdown | `reviewWorkspaceChanges` | 部分 |
| H-06 | Security Review | 无独立安全审查 | 无 | 缺失 |
| H-07 | 审查结果可跳到 `file:line` | Markdown 文档里是纯文本路径 | `gitBridge.ts` | 部分 |
| H-08 | 合并冲突 CodeLens 一键解决 | 有 `Resolve with T-Nexus AI` | `mergeConflict.ts` | 部分 |
| H-09 | 冲突解决后 Diff 审阅 | 直接替换冲突块 | `mergeConflict.ts` | 部分 |
| H-10 | `@Git` 含当前分支相对主干的 commit 列表 | 只有 working tree diff | `collectGitContext` | 部分 |
| H-11 | Git blame / PR 评论上下文 | 无 | 无 | 缺失 |

---

## 19. 多 Agent、Worktree、后台与云

| ID | Cursor | T-Nexus 现状 | 证据 | 状态 |
| :--- | :--- | :--- | :--- | :--- |
| W-01 | 同一窗口多 Agent 并行 | 多聊天标签可并行请求 | `useChatTabs.ts` | 部分 |
| W-02 | Git worktree 隔离并行，完成后 Apply/Merge | 命令面板创建 worktree 并新窗口打开；合并是 `git merge --no-ff` + 强制删 worktree | `worktreeManager.ts` | 部分 |
| W-03 | Best-of-N 多模型同时跑再挑选 | 无 | 无 | 缺失 |
| W-04 | Agents 面板看全部任务状态、通知、取消 | 无 | 无 | 缺失 |
| W-05 | 后台 Agent：关掉聊天仍继续，完成后通知 | 切 tab 可继续；关窗口/重载不保证；无系统通知 | `useAutoSaveSession`、session 内存 | 部分 |
| W-06 | Cloud Agents：独立 VM、关机后续跑、开 PR | 无云后端 | 产品定位本地 | 非目标 |
| W-07 | Cloud 与 Local 互相 handoff | 无 | 无 | 非目标 |
| W-08 | `/in-cloud`、`/autopilot` | 无 | 无 | 非目标 |
| W-09 | 从 Web / iOS / Slack / Teams / GitHub / Linear / Jira / API 启动 Agent | 无 | 无 | 非目标 |
| W-10 | 云端 computer use、截图/视频产物 | 无 | 无 | 非目标 |
| W-11 | 环境配置 `.cursor/environment.json`、快照、Dockerfile | 无 | 无 | 非目标 |
| W-12 | 子代理丢到云端跑 | 无 | 无 | 非目标 |
| W-13 | Projects：协调者拆任务给多个 Agent | 内置于 Agent 模式（非 Composer 可选模式）：`todo_write` 拆解任务、内置协调者提示自动并行委派子代理（单轮最多 4 个并发）、聚合验证；未做跨项目/云端 worker 与任务看板 | `prompts.rs`、`subagent_pool.rs` | 部分（本地内置协调） |
| W-14 | `/goal` 长程目标直到完成 | 无 | 无 | 缺失 |
| W-15 | Automations：定时/事件触发 Agent | 无 | 无 | 缺失 |

---

## 20. 浏览器、设计与多模态扩展

| ID | Cursor | T-Nexus 现状 | 证据 | 状态 |
| :--- | :--- | :--- | :--- | :--- |
| E-01 | 内置 Browser，Agent 可操作并截图验收 | 无 | 无 | 缺失 |
| E-02 | 把浏览器页作为 `@` 上下文 | 无 | 无 | 缺失 |
| E-03 | Design / 视觉编辑 / 截图改 UI | 只能用户粘贴截图给模型看 | 图片附件 | 部分 |
| E-04 | Canvas / 可视化产物面板 | 无 | 无 | 缺失 |
| E-05 | 读 PDF、图片文件、设计导出 | 无 | 无 | 缺失 |
| E-06 | Notebook 单元格级读写执行 | 无 | 无 | 缺失 |

---

## 21. 编辑器周边 AI

| ID | Cursor | T-Nexus 现状 | 证据 | 状态 |
| :--- | :--- | :--- | :--- | :--- |
| F-01 | 悬停 Explain / 快速编辑 | 无 | 无 | 缺失 |
| F-02 | 诊断旁 Fix with AI | 无 Code Action | 无 | 缺失 |
| F-03 | 选中代码生成测试/注释/文档的编辑器命令 | 只能靠聊天 slash | `slashCommands.ts` | 部分 |
| F-04 | 粘贴时智能导入/格式化（非 Tab） | 无 | 无 | 缺失 |
| F-05 | 重命名符号时 AI 提示相关修改 | 无 | 无 | 缺失 |
| F-06 | 终端/输出面板错误装饰 + 一键修 | 仅命令面板 Fix Last Terminal Error | `extension.ts` | 部分 |

---

## 22. 文档、宣称与实现漂移（对齐工作本身的问题）

这些不是 Cursor 功能，但会阻碍持续对齐，必须修。

| ID | 问题 | 证据 | 状态 |
| :--- | :--- | :--- | :--- |
| Z-01 | `docs/ROADMAP_CURSOR_PARITY.md` 几乎全勾完成，与代码不符 | 该文件 vs 本台账 | 宣称完成但未对齐 |
| Z-02 | README / CHANGELOG 写 Full `@` Context、Bugbot 风格 Review、Privacy 等，实现是缩水版 | `README.md`、`CHANGELOG.md` | 宣称完成但未对齐 |
| Z-03 | `docs/ARCHITECTURE.md` 仍写运行数据在 `<workspace>/.t-nexus/`，实现已迁到 `~/.t-nexus/workspaces/` | `ARCHITECTURE.md`、`core-index`、`core-checkpoint` | 行为不一致 |
| Z-04 | 协议默认 `auto_run: true`，UI/设置默认 false | `agent.rs`、`package.json` | 行为不一致 |
| Z-05 | `t-nexus` CLI 安装路径写死开发者本机 App 路径 | `terminalAi.ts` | 行为不一致 |
| Z-06 | 旧 sprint spec 多数标 Implemented，但大量交互未按 Cursor 验收 | `docs/specs/*.md` | 宣称完成但未对齐 |
| Z-07 | 设置页文案承诺 MCP 实时状态、Rules 入口，但无 OAuth/启停/工具级开关 | `settingsHtml.ts` | 部分 |

---

## 23. 已具备、但仍须按 Cursor 手感验收的基础项

这些不是“没有”，而是**有骨架**。对齐完成前不得标已对齐。

| ID | 已有骨架 | 仍缺的验收点 |
| :--- | :--- | :--- |
| Y-01 | 右侧聊天 Webview | 布局、快捷键、全屏、Agents Window |
| Y-02 | Agent 循环 + 流式文本 | 多轮 tool 记忆、步数、并行工具、steer |
| Y-03 | Plan / Debug / Chat 四个选项 | Ask 工具化、Plan Build、Debug 工作流、Manual/Custom |
| Y-04 | Stop / cancel | 审批、MCP、终端、Cmd+K 全链路取消 |
| Y-05 | `@` 文件列表 | 键盘、分组、全库、手打解析、芯片跳转 |
| Y-06 | 图片粘贴 | 工作区读图、按钮、拖文件 |
| Y-07 | Checkpoint 回滚 | 时间线预览、只回滚文件不裁对话、hunk 审阅 |
| Y-08 | MCP tools | resources/prompts/OAuth/审批/设置管理 |
| Y-09 | 混合检索 | 增量监听、`.cursorignore`、来源展示 |
| Y-10 | 多供应商 BYOK | Auto、Max、thinking、Secret Storage、用量 |
| Y-11 | Worktree 命令 | Agents 面板、Best-of-N、合并审阅 |
| Y-12 | 中英切换 | 全量文案、设置页、欢迎页、CodeLens |

---

## 24. 建议的持续对齐顺序

按「不修就无法称为 Cursor 对齐」排序，而不是按旧 sprint 编号。

1. **正确性**：U-23 多轮 tool 轨迹；Z-01/Z-02 停止虚假完成宣称。
2. **Agent 闭环**：T-09/T-01/T-03/T-10/T-13/T-17；M-09 步数；Q-07 中途插话。
3. **审阅**：R-02/R-04/R-05/R-09；K-01/K-04/K-05。
4. **模式**：M-01 Ask 工具化；M-03/M-04 Plan + Build。
5. **Tab**：B-01 默认策略、B-03/B-05/B-06/B-13。
6. **上下文**：A-01/A-04/A-10/A-15/A-16/A-17。
7. **定制化**：G-03/G-04/G-09/G-12；X-04/X-06。
8. **产品化**：L-01/L-07/L-10/L-11；D-08/D-14。
9. **明确非目标**：云端 / 团队 / 多入口（用户确认云端不做）。条目留在台账，不进入实现队列。

---

## 25. 维护记录

| 日期 | 变更 |
| :--- | :--- |
| 2026-12-19 | 初版。按代码核对列出全部已知差异；旧路线图勾选作废为验收依据。 |
| 2026-12-19 | 补 L-14、修正 D-02/X-07/I-02 表述，并给旧路线图加上验收作废声明。 |
| 2026-12-19 | 本地全量实现轮次：协议/Agent/UI/扩展已按台账落地，状态待用户验收后再改「已对齐」。云端/团队项保留为缺失或本地替身。 |
| 2026-12-19 | 补齐 Chat `sources`、PDF 文本抽取、嵌套 AGENTS、全局 ignore、本地 usage、Best-of-N 并行标签、`@blame`、`/side` `/btw`、标签拖拽。云端项仍缺失。 |
| 2026-12-19 | 继续落地 Cmd+K 评论输入条与流式写入、集成终端 Agent 命令、可点击/输入的浏览器替身、MCP OAuth、Tab 行尾改写与跨文件跳转、Auto 任务路由、模型抽取 Memories、hunk 装饰、远程 workspace 扩展宿主。状态仍待用户验收。 |
| 2026-12-19 | 聊天侧栏按 Cursor 主路径重排：消息区撑满可滚、输入改为底部卡片、模式/模型改胶囊菜单、空状态居中。状态仍待用户验收，未标已对齐。 |
| 2026-12-19 | 思考过程改为流式展开、结束后显示耗时可再点开；命令审核改为 Run / Skip / Always run 卡片；设置页改为左侧分区的独立中心。状态仍待用户验收。 |
| 2026-12-19 | 继续按聊天时间线、工具摘要、命令卡输出、设置对齐/自动保存、Agents 列表、Cmd+K diff、Tab 改写预览、隐私拦截、图像 API、无头 CLI、浏览器截图推进本地对齐。状态仍待用户验收。 |
| 2026-12-19 | 把思考/工具/正文按时间线穿插渲染；命令卡接收实时输出；Plan 可编辑后 Build；提问可手输；hunk 用 CodeLens 逐段接受/拒绝；设置可开关 MCP 并预览规则。状态仍待用户验收。 |
| 2026-12-20 | 用户确认云端不做。W-06–W-12、G-07、S-14、V-09 及托管账单改为非目标，留在台账，不进入实现队列。 |
| 2026-12-20 | 对照目标改为当前 Cursor 3.34.14 / 现行文档。第 11 章旧 Cmd+K 行内编辑不再作为默认快捷键验收；现行 `Cmd+K` 是 Add Selection to Agent。状态仍待用户验收，未标已对齐。 |

后续每对齐一项，在对应行把状态改为 **已对齐**，并在本章追加一行：日期、ID、验收人、证据（命令/截图/测试名）。

---

## 26. 本轮实现后核对（待你验收）

第 1–23 章表格仍保留初版差异描述，方便对照 Cursor。下面按**当前代码**列出你验收时该看的状态。未写「已对齐」。

### 26.1 本地主路径：代码已落地，等你按 Cursor 手感验收

快捷键 `Cmd+I/L/./`、模式 Ask/Plan/Debug/Manual/Custom、steer/queue、Keep 持久化、Checkpoint 只回滚文件、Fast Apply `edit/apply`、U-23 tool 轨迹、glob/regex grep、web_fetch、fetch_rules、delete/rename、后台 job、ask_question、todo、read_lints、MCP resources/prompts、未保存 buffer、`.cursorignore`、Secret Storage、Tab 默认开启、Rules frontmatter、Skills、Hooks、Plan Build、审阅条按文件 Undo/Keep、索引进度、create/delete/rename 增量索引、Chat 注入 Rules、`@` 键盘选择与手打解析、拖文件、语音按钮、Max/reasoning、Find in chat、usage 展示、Markdown 链接/`file:line`、空状态建议、CLI prompt 文件、Simple Browser、Agents Window 说明页。

聊天侧栏本轮另做了视觉重排：消息区可滚动撑满、Composer 收成底部圆角卡片、模式/模型改为胶囊下拉、Max/思考/自动执行收入 `···` 菜单。请按 Cursor 侧栏手感验收，不要按旧表格直接勾已对齐。

本轮另补：

| ID | 当前代码 | 验收要点 |
| :--- | :--- | :--- |
| U-12 / I-10 | Chat 结束 chunk 带 `sources`，消息下可点开文件 | 开 `@Codebase` 问一个仓库问题，回答下方出现可点击来源 |
| A-14 / H-11 | `@blame` 读取当前文件前 80 行 `git blame` | Composer 输入 `@blame` 发送 |
| A-20 / E-05 | `read_file` 对 PDF 抽取可打印字符串 | Agent 读一个含英文的 PDF |
| G-02 | 递归收集子目录 `AGENTS.md`（深度 4） | 在子包放 `AGENTS.md` 后跑 Agent |
| V-04 | 设置页可打开 `~/.t-nexus/ignore` | 写入 glob 后确认索引/读文件被忽略 |
| D-16 | `~/.t-nexus/usage.jsonl` + 命令 Show Local Usage | 跑一轮 Agent 后看汇总 |
| W-03 | Best of N 会新开标签并发送同一 prompt | 命令面板 Best of N，填 prompt |
| S-02 | 标签可拖拽重排 | 拖动聊天标签 |
| S-08 | 运行中 `/side` `/btw` 走 steer | Agent 运行中发送 `/side 这个问题` |
| U-07 | Markdown 支持图片语法 `![alt](url)` | 回答里出现图片链接 |
| R-05 | Checkpoint 后给改动行加绿色装饰；`Review Checkpoint Hunks` 可按 hunk Accept/Reject | Agent 改文件后看编辑器绿底，再按 hunk 拒绝 |
| T-23 | 设置页可打开 command sandbox | 打开后跑会访问网络的命令，应失败或被拦 |
| G-08 | 保存会话后调用 `memory/extract` 把模型抽取的事实写入 Memories | 完成一轮对话后打开 Memories，应出现事实句而不是只有标题 |
| P-03 | 终端右键 / `Cmd+L`（终端焦点）把选中输出加入聊天 | 终端选中一段输出后 Add to Chat |
| K-01 / K-04 / K-07 / K-09 | Cmd+K 在选区旁打开评论输入条；`edit/inline` 流式写入；`Opt+Enter` 只提问；多选区逐段生成 | 选中代码 Cmd+K，输入指令，观察流式替换后 Accept/Reject |
| T-19 / P-05 | `TNEXUS_HOST_UI=1` 时 `run_command` 走 VS Code 集成终端并回传输出 | Agent 跑 `echo hello`，应出现 `T-Nexus Agent` 终端 |
| T-28 / E-01 | `browser_navigate/snapshot/click/type` 打开 IDE 浏览器面板 | Agent 打开一个 https 页面后 snapshot / click |
| X-04 | 命令与设置页 `MCP OAuth Login` 走本机回调 PKCE | 对带 url 的 HTTP MCP 执行登录，mcp.json 出现 Bearer |
| B-03 / B-06 / B-07 | Tab 在行尾有剩余文本时可 `replace_to_eol`；接受后跳到文件内或其它文件的相似行 | 接受一次 Tab 补全，观察跳转 |
| D-01 | Auto 按图片/reasoning/Max/Ask-Chat 快模型/默认首项路由预设列表 | 模型选 auto，带图提问应偏向视觉预设 |
| I-09 | 扩展 `extensionKind: workspace`，远程窗口在远程主机启动 daemon 并索引 | SSH 打开远程文件夹后执行 Index Workspace |
| L-10 | 检查更新可打开 release 页并下载 asset | Check for Updates，有新版本时可打开下载 |
| A-10 / A-13 / E-02 | `@past` 注入最近会话预览；`@browser` 注入当前 IDE 浏览器快照 | 先让 Agent 打开网页，再 Composer `@browser` 发送 |
| U-思考 | 思考、工具、正文按事件顺序穿插；结束后折叠为耗时标题 | 发一条会先思考再改文件的 Agent 任务 |
| T-命令卡 | 批准后卡片内追加实时终端输出 | 让 Agent 跑一条稍长命令，看卡片输出增长 |
| M-Plan | 计划文档可编辑，Build 会带上修改后的正文 | Plan 模式出计划后改两行再点 Build |

### 26.2 仍弱于 Cursor 的本地项（可继续做，但本轮是替身或骨架）

| ID | 仍缺什么 |
| :--- | :--- |
| K-01 | Cmd+K 在选区旁打开评论输入条；生成后在编辑器内红绿展示删除/新增，Accept / Reject，不另开 diff 页 |
| K-10 | 终端 Cmd+K 在当前编辑区打开终端输入面板，Enter 提交 |
| R-05 | hunk 审阅给新增行绿底、删除行红底，CodeLens 逐段 Accept / Reject；自动取最近匹配 checkpoint |
| T-19 / P-05 | 无 shell integration 时把命令写入临时日志并回传退出码 |
| T-23 / V-07 | Linux 用 `unshare --net`；Windows 沙箱同时设置 HTTP/HTTPS/ALL/npm/pip 代理到关闭端口 |
| T-28 / E-01 | 有 Chrome 时走 CDP 真页面；否则回退 HTML 面板 |
| B-03 | Tab 幽灵文本出现时同步在行内显示 `+/-` diff，不必先悬停；`Cmd+→` 可按词接受 |
| D-01 | Auto 按图片、推理、重构、问答、改代码等任务线索挑选已启用模型 |
| G-08 | Memories 抽取偏好、工具链和项目约束；mock 模式也会收项目相关句子 |
| L-10 | 启动后静默检查 release，有新版本则下载到临时目录；本机可用 `scripts/package-dmg.sh` 打 DMG |
| L-11 | `t-nexus agent` / `tui` / `acp` 均可跑；ACP 会推送 `session/update` |
| I-09 | 远程索引需在真实 SSH/WSL 窗口验收 |
| T-29 | 图像生成优先走供应商接口，聊天内预览生成结果 |
| V-01 | Privacy Mode 拦截 web/browser 与远程 embedding；BYOK 模型请求仍发往用户配置的接口，与 Cursor 一致 |
| L-14 | IDE 用 localhost TCP 连接 daemon；关窗时若 Agent 仍在跑则保留 daemon，下次打开提示完成 |

### 26.3 明确非目标（云端不做）

用户已确认云端不做。下列条目继续留在台账，状态为 **非目标**，不进入后续实现对齐：

- 第 19 章 W-06 至 W-12：Cloud Agents、handoff、`/in-cloud`、外部入口、云端 computer use、云环境配置、云端子代理
- G-07 Team Rules、S-14 跨设备同步、V-09 企业强制策略、托管账单

W-13 Projects、W-14 `/goal`、W-15 Automations 若做成纯本地能力，仍可按本地项继续对齐。

---

## 27. 当前产品面（Cursor 3.34.14 / 2026-12 文档，待你验收）

第 1–23 章保留初版差异，其中凡把默认 `Cmd+K` 写成行内编辑的条目，只作历史对照。本轮按**现在正在用的产品**改本地主路径。未写「已对齐」。

| ID | 现行行为 | 本轮代码 | 验收 |
| :--- | :--- | :--- | :--- |
| C-01 | 编辑器/终端 `Cmd+K`、编辑器 `Cmd+Shift+K`：Add Selection to Agent | `chatKeys.ts`、`package.json` | 选中代码按 `Cmd+K`，应新开聊天并带上选区芯片 |
| C-02 | `Cmd+L` / `Cmd+I` 切换侧栏；有选区则加入新对话 | `toggleChat` | 有选区时 `Cmd+L` 新开对话并附带选区 |
| C-03 | 有选区时 `Cmd+Shift+L` 加入当前对话 | `addSelectionToChat` | 当前对话出现选区芯片，不新开标签 |
| C-04 | `Cmd+.` 打开模式菜单；输入框 `Shift+Tab` 轮换模式 | Composer / `openModeMenu` | 聊天聚焦后 `Cmd+.` 弹出模式列表 |
| C-05 | `Cmd+Shift+J` 设置；`Cmd+R`/`Cmd+N` 新对话；`Cmd+[`/`Cmd+]` 前后标签；`Cmd+W` 关闭；`Cmd+Shift+Backspace` 取消 | `package.json` keybindings | 聊天聚焦后逐项按键 |
| C-06 | 忙碌时 Enter 排队，连按两次 Enter 或 `Cmd+Enter` 立即 steer | `composerKeys.ts` | Agent 运行中输入跟进，分别试排队与立即发送 |
| C-07 | Composer 露出 `@` / 附件 / 麦克风；上下文环常显；粘贴代码作为上下文 | `ComposerBar.tsx`、`Composer.tsx` | 看输入条右侧按钮；粘贴一段多行代码应变芯片 |
| C-08 | `/` 列出 Skills；`Option+Enter` 把 Skill 固定为 Mode | `skillCommands.ts`、`skills.rs` | 输入 `/` 应看到技能；Option+Enter 后出现 `/skill` 徽章 |
| C-09 | `@` 可选文件夹后输入 `/` 下钻；`@Chats` 列出历史会话；`@Commit` / `@Branch` | `mentionsQuery.ts`、`gitBridge.ts` | `@src/` 后继续输入；`@Chats` 出现会话 id |
| C-10 | `/side` `/btw` 打开独立侧聊，父对话作隐藏上下文 | `useNexusSession.ts` | 发送 `/side 这个问题` 应新开标签 |
| C-11 | Agent 结束后 Review 条提供 Find Issues | `ReviewBar.tsx` | 有待审文件时点 Find Issues |
| C-12 | 工具调用不再用 80 步当默认上限 | `max_steps` 默认 200，clamp 2000 | 设置里 `tnexus.agent.maxSteps` 默认为 200 |
| C-13 | 云端、托管语音对话、Bugbot SaaS | 非目标 | 不验收为本地必做 |

命令面板仍保留 Inline Edit 与 Terminal AI Command，只是不再占用默认 `Cmd+K`。

---

## 28. 会话界面显示与交互（对照本机 Cursor 3.34.14 与 2026-12-09 文档，待你验收）

Computer Use 无法截取当前 Grok Build 窗口。本轮对照本机 `/Applications/Cursor.app` **3.34.14** 的 glass CSS/JS：transcript **15px / 24px**，用户消息 padding **8px 12px**、radius **12px**；以及当前文档 Agents Window 左侧时间线。未写「已对齐」。

| ID | 现行表现 | 本轮代码 | 验收 |
| :--- | :--- | :--- | :--- |
| SUI-01 | 会话是左侧时间线；用户原文 15/24，玻璃底 12px 圆角 | `session.css`、`MessageItem.tsx` | 发一条消息，用户原文在左侧，悬停才出现操作 |
| SUI-02 | 思考完成后显示 `Thought 2s` | `ThinkingBlock.tsx` | 跑一轮带思考的回复 |
| SUI-03 | 工具行是 `Read path` / `Editing path` | `toolSummary.ts`、`ToolCards.tsx` | 让 Agent 读文件、改文件 |
| SUI-04 | 空输入占位 `Ask T-Nexus to build, fix bugs, explore…`，有对话后 `Send follow-up` | `composerPlaceholder.ts` | 新对话和跟进各看一次占位符 |
| SUI-05 | 输入条始终露出模型、`Local`、上下文百分比 | `ComposerBar.tsx` | 看输入条：模式旁有模型名 |
| SUI-06 | 审阅条是 `Review · N files changed`，文件名可点开 diff，并保留 Find Issues | `ReviewBar.tsx` | 有文件改动后看输入框上方 |
| SUI-07 | 云端会话、托管语音对话 | 非目标 | 不验收为本地必做 |

---

## 29. 会话交互逐项核对清单（本轮预览点验，待你验收）

对照当前 Grok Build / 本机 Cursor 3.34.14 会话 Markdown 与交互。Computer Use 不能截 Grok Build 窗口，样式以本机 `ui-markdown` / `--cursor-font-size-transcript: 15px` 为准。解析器已换成 CommonMark + GFM（`react-markdown` + `remark-gfm`），见 `docs/specs/028-gfm-markdown-renderer.md`。本轮在 `http://127.0.0.1:5177/` 注入会话后一项项点验。未写「已对齐」。

| ID | 交互点 | 预期 | 本轮代码 | 预览核对 |
| :--- | :--- | :--- | :--- | :--- |
| IX-01 | 空对话占位 | `让 T-Nexus 构建、修问题、探索代码…` | `composerPlaceholder.ts` | 已看到该占位 |
| IX-02 | 有历史后占位 | `发送后续` | 同上 | 注入用户消息后已看到 |
| IX-03 | 用户原文 | 左侧玻璃卡片，15/24，padding 8×12，圆角 12 | `session.css` | 计算样式 8px 12px / 12px / 15/24 |
| IX-04 | 消息悬停操作 | 默认隐藏，悬停出现编辑/重试/分叉/复制 | `MessageItem.tsx` | 无障碍树已有编辑/分叉/复制/重新生成 |
| IX-05 | 思考中 / 思考完成 | 进行中展开并显示 `思考中`；完成后 `思考 2s`，默认折叠，点开见正文 | `ThinkingBlock.tsx` | 已点开 `思考 2s`；忙碌注入后看到 `思考中` 自动展开 |
| IX-06 | 读文件工具 | `Read path` | `ToolCards.tsx` | 已看到 `Read packages/webview-ui/src/App.tsx`，点开有输出和复制 |
| IX-07 | 改文件进行中 | `Editing path` | 同上 | 已看到 `Editing packages/webview-ui/src/App.tsx` |
| IX-08 | Markdown 标题 | h1 22/28、h2 19/26、h3 17/24，字重 600 | `markdown.css` | GFM 预览已看到 标题一 / 标题二 / 标题三 |
| IX-09 | Markdown 段落 | 源码连续行合成一段，段间距 12px | `MarkdownBody.tsx` | GFM 预览两行合成「连续两行应该合成一段。 第二行继续同一段。」 |
| IX-10 | 无序/嵌套列表 | 一级 disc，二级 circle，左缩进 24px | 同上 | GFM 预览已看到无序项与嵌套「嵌套项」 |
| IX-11 | 有序列表 | `1.` `2.`，前面不再叠圆点 | 同上 | GFM 预览已看到有序一 / 有序二 |
| IX-12 | 任务列表 | 只有复选框，不再叠圆点 | 同上 | GFM 预览已看到待办/已完成 |
| IX-13 | 引用 | 一块圆角竖条，两行引用 | 同上 | GFM 预览已看到引用第一行/第二行 |
| IX-14 | 表格 | 15/24，圆角表框，表头不加粗底 | `markdown.css` | GFM 预览已看到列A/列B |
| IX-15 | 分隔线 | 可见横线 | 同上 | GFM 样本含 `---` |
| IX-16 | 行内样式 | 粗体、斜体、行内代码、链接 | `MarkdownBody.tsx` | GFM 预览已看到加粗、倾斜、`const x = 1`、Cursor 链接；`<http://127.0.0.1:8000>` 显示为 `http://127.0.0.1:8000`。链接改为按钮，避免 webview 默认打开和 `editor/openExternal` 各开一次 |
| IX-17 | `file:line` | 可点击 | `markdownFileLinks.ts` | GFM 预览已生成 `packages/webview-ui/src/App.tsx:71` 按钮 |
| IX-18 | 代码块 | 语言名；聚焦后出现复制/运行/应用 | `MarkdownBody.tsx` | GFM 预览已看到 ts / bash 代码卡 |
| IX-19 | 输入条 | 模式、Auto、`Local`、百分比 | `ComposerBar.tsx` | 已看到 Agent / Auto / Local / 0% |
| IX-20 | `@` 菜单 | 输入 `@` 弹出分组 | `Composer.tsx` | 已看到上下文/文件夹/文档/文件 |
| IX-21 | `/` 菜单 | 输入 `/` 弹出命令 | 同上 | 已看到 `/edit` `/explain` `/fix` |
| IX-22 | 审阅条 | `审阅 · N 个文件已更改`，文件名，查找问题 | `ReviewBar.tsx` | 已看到 `审阅 · 1 个文件已更改` 与 App.tsx |
| IX-23 | 命令审核卡 | 运行 / 跳过 | `ApprovalCards.tsx` | 已看到审核命令与运行/跳过 |
| IX-24 | 对话查找 | `Cmd+F` 打开查找；能命中思考、工具路径和正文 | `App.tsx`、`messageFind.ts` | 查找 `App` 后仍保留思考、Read、Edited |
| IX-25 | 标签 | 加号新建；新标签清空输入和查找 | `Header.tsx`、`App.tsx` | 新标签占位回到空对话文案，输入和查找已清空 |
| IX-26 | 云端 / 托管语音 | 非目标 | — | 不验收 |
| IX-27 | 列表后接空行再接正文 | 列表结束后继续渲染后续段落/代码，不崩页 | `MarkdownBody.tsx` | GFM 预览列表后的引用、表格、代码块都渲染出来；历史会话 14 条 158ms 载入，来回切换 80ms |
