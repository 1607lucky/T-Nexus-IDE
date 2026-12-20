# T-Nexus IDE — Full Cursor Parity Master Checklist

> **验收作废声明（2026-12-19）**：本文件大量条目标为 `[x]`，与当前代码不符。持续对齐、验收、提测一律以 [`docs/CURSOR_PARITY_GAPS.md`](./CURSOR_PARITY_GAPS.md) 为准。本清单仅保留为历史迭代记录。

本清单完整对标 **Cursor** 的全部核心与进阶能力，按 **11 大能力域** 拆解为可执行、可验收的工程目标。
所有迭代均须严格遵循 `AGENTS.md`（薄 UI 壳 + 厚 Rust 核、Spec-First、单文件 ≤ 400 行、9 项质量门禁 0 errors / 0 warnings）。

---

## 0. 已完成基线（Baseline）

- [x] **架构与工程门禁**：VS Code 外壳 + Rust Core Engine（`tnexus-daemon` NDJSON-RPC 2.0），9 项自动化质量门禁（含 `ts-rs` Rust -> TS 协议自动生成与防漂移校验）
- [x] **独立桌面应用**：macOS Apple Silicon `T-Nexus IDE.app`（独立 `.t-nexus/` 配置目录 + Open VSX + 右侧辅助侧边栏默认停靠 + 去除左侧图标）
- [x] **基础交互**：`Cmd+L` 呼出并聚焦右侧聊天、右上角 `⚙` 设置菜单（T-Nexus / VS Code）、`Stop` 实时中断（`request/cancel`）
- [x] **核心 AI 链路**：OpenAI 兼容流式 Chat + 多步 Agent 循环 + HTTP 429/502/503/504 自动指数退避重试 + `Cmd+K` 基础内联编辑 + 基础 Tab 补全
- [x] **工作区工具与安全**：`search_codebase`（Tantivy BM25）、`read_file`、`edit_file`（3-tier Fast Apply）、`write_file`、`run_command`（可取消子进程）、Shadow Checkpoint 一键回滚、Stdio MCP Client（`.t-nexus/mcp.json`）

---

## 1. 对话模式与 Agent 编排（Chat / Agent / Plan / Debug）

- [x] **1.1 多模式切换**：完整支持 **Agent**（自主读写执行）、**Plan**（只读架构规划）、**Debug**（科学假设验证与日志插桩定位根因模式）与 **Chat**（只读问答）四模式切换
- [x] **1.2 Agent 实时流式推理**：`core-llm` 支持带 `tools` 的 SSE 流式解析，边生成边流式输出文本与工具参数（消除整轮等待）
- [x] **1.3 Reasoning / Thinking 折叠展示**：兼容 DeepSeek-R1 / Claude / OpenAI 推理模型的 `reasoning_content` / thinking 区块折叠渲染
- [x] **1.4 上下文窗口监控与压缩**：Composer 底部实时显示估算 Token 占用（`~N tok`），Rust `core-agent` 自动对历史冗长工具输出做本地上下文预算裁剪，Header 提供一键 **Compact** 摘要压缩
- [x] **1.5 消息编辑、重试与会话分叉**：支持编辑任意历史用户消息并从该节点重新生成、单条 Assistant 回复重试（Retry）、从任意节点分叉为独立新会话（Fork）以及一键导出 Markdown 到剪贴板（Export）
- [x] **1.6 消息队列与中途插话**：Agent 运行中保持输入框可用，支持继续输入并点击 **Queue** 或按回车加入排队条（可单条取消），当前轮次完成后自动无缝接力执行
- [x] **1.7 多模态图片输入**：Composer 支持 `Cmd+V` 粘贴截图与拖拽图片（单次最多 4 张、缩略图预览），`core-llm` 原生序列化为 OpenAI / Gemini / Ollama `image_url` 与 Anthropic `base64` 图片块

---

## 2. `@` 上下文引用体系（Full `@` Mentions）

- [x] **2.1 `Cmd+L` / `Cmd+Shift+L` 选中代码带入**：编辑器选中代码按 `Cmd+L` 自动带入带路径与行号的代码芯片；`Cmd+Shift+L` 支持连续追加多段代码
- [x] **2.2 当前活动文件自动感知**：每次发送自动注入 `<ide_state>`（当前活动文件路径、光标行号与最多 8 个已打开标签页列表），无需手动 `@file`
- [x] **2.3 `@Files` / `@Folders`**：输入框输入 `@` 模糊搜索并引用任意文件与工作区文件夹（以 `/` 结尾的目录自动附带目录文件列表）
- [x] **2.4 `@Code` / `@Symbols`**：输入 `@symbols` 一键附带当前活动文件的 LSP 符号大纲（函数、结构体、类、方法及精确行号范围）
- [x] **2.5 `@Git`**：引用当前 Working Tree Diff、Staged Diff 与 `git status`（输入 `@git` 即可附带）
- [x] **2.6 `@Terminal`**：监听 VS Code 终端 Shell Execution 历史，输入 `@terminal` 一键引用最近执行的命令与退出码
- [x] **2.7 `@Diagnostics`（`@Linter Errors`）**：一键注入当前文件或整个工作区的编译/类型/Lint 报错
- [x] **2.8 `@Docs`**：提供 `t-nexus.addDocUrl` 命令抓取第三方框架文档 URL 并本地缓存至 `~/.t-nexus/docs/<slug>.md`，对话输入 `@doc:<slug>` 随时引用
- [x] **2.9 `@Web`**：内置免中转的本地联网搜索工具（`web_search`），Agent 与 Plan 模式均可实时检索外部 API 文档与报错解决方案
- [x] **2.10 `@Notepads` / `@Rules`**：支持通过 `@rules` 引用当前生效规则与记忆，通过 `@notepad:<name>` 跨会话复用全局备忘录

---

## 3. 代码渲染、Diff 审阅、Checkpoint 与 `Cmd+K`

- [x] **3.1 Markdown 完整渲染与语法高亮**：支持标题、列表、加粗、行内代码、GFM 表格、围栏代码块与多语言词法 Token 语法高亮（`codeHighlight.tsx`，原生适配 VS Code 主题变量）
- [x] **3.2 代码块操作栏（Copy / Apply / Run）**：代码块右上角一键 **Copy**、一键 **Apply** 到当前编辑器，Shell/Bash/Zsh 代码块支持一键 **Run** 直发集成终端执行
- [x] **3.3 变更文件审阅条（Composer Review Bar）**：Composer 上方汇总本轮 Agent 修改的文件列表，支持点击打开文件、单文件 **Undo** 与全局 **Keep All**
- [x] **3.4 编辑器内联 Diff 与 Hunk 级审批**：`Cmd+K` 直接在编辑器原地插入改动并以绿色行内装饰高亮，上方提供内联 **Accept AI Edit / Reject / Follow-up** CodeLens
- [x] **3.5 Checkpoint 时间轴与双态恢复**：每轮编辑自动打点，点击 **Rollback** 时同步恢复磁盘文件并将对话上下文回退到该 Checkpoint 节点
- [x] **3.6 `Cmd+K` 增强**：支持空选区光标处直接生成代码、内联高亮审阅（替代独立 Diff Tab）以及 **Follow-up** 连续追问微调（保留原始回滚快照）
- [x] **3.7 终端 `Cmd+K`**：在集成终端内按 `Cmd+K`（`t-nexus.terminalCommand`），用自然语言生成安全 Shell 命令并支持确认后一键执行、仅插入或取消

---

## 4. Tab 智能补全与预测编辑（Cursor Tab）

- [x] **4.1 多行替换与改写预览**：`nextEdit.ts` 支持基于上下文对光标周边多行代码块进行改写预测并确认后原地替换
- [x] **4.2 Edit History 驱动的 Next Edit Prediction**：监听 `onDidChangeTextDocument` 维护最近编辑历史环缓冲区，自动注入 Tab 补全与 `t-nexus.nextEditPredict` 多行联动预测
- [x] **4.3 自动 Import 补全**：按 `Tab` 接受补全或应用 Next Edit 后自动触发 LSP `source.addMissingImports` 补齐缺失导入语句
- [x] **4.4 低延迟优化**：支持独立快模型配置（`tnexus.completion.model`）、64 条局部前缀 LRU 缓存（重复位置 0ms 命中）与 250ms 防抖自动取消过期补全请求

---

## 5. 终端执行、LSP 自愈与安全审批

- [x] **5.1 交互式 PTY 与终端输出净化**：`core-pty` 支持交互式 `stdin_input` 管道输入（应对交互提示）、ANSI 彩色控制码自动剥离、本地监听端口检测（`localhost`/`127.0.0.1`/`0.0.0.0`）、可取消超时管理与有界输出截断
- [x] **5.2 高危操作人工审批（Human-in-the-Loop）**：执行 `run_command` 前弹出确认卡片（**Run / Reject**）并通过 `agent/approve` RPC 恢复执行
- [x] **5.3 Auto-run（Yolo）与命令黑白名单**：Composer 提供 `Auto` 自动执行开关，且内置高危命令黑名单（`rm -rf`、`sudo`、`git push --force`、`git reset --hard` 等）强制拦截审批
- [x] **5.4 LSP 诊断自动闭环**：Agent 每次 `edit_file` / `write_file` 后自动发出 `diagnostics_requested`，扩展层采集 `vscode.languages.getDiagnostics()` 并通过 `agent/diagnostics` RPC 回传，注入工具输出驱动 Agent 自愈修复
- [x] **5.5 终端报错一键修复**：命令面板提供 `t-nexus.fixTerminalError`（Fix Last Terminal Error with AI），自动捕获最近失败终端命令并打开右侧聊天注入修复
- [x] **5.6 工作区忽略与敏感文件保护**：支持 `.t-nexusignore`（同时约束 `core-index` 索引与 `core-agent` 读写沙箱），默认阻断 `.git/`、`.env*`（允许 `.env.example`）、`*.pem`/`*.key`、`id_rsa`/`credentials.json` 等敏感文件

---

## 6. 代码库索引与混合检索引擎（`core-index`）

- [x] **6.1 实时文件监听自动增量索引**：保存文件时防抖（1.5s）自动触发后台 `blake3` + Tantivy 增量索引并实时刷新状态栏统计
- [x] **6.2 AST 语义结构分块**：新增 `ast_chunker.rs` 支持 Rust / TS / JS / Go / Python / Java / C / C++ 平衡括号与缩进作用域级精准函数/类/结构体分块
- [x] **6.3 向量语义索引与混合检索（Hybrid Search）**：内置零依赖 256 维三元组/词干向量 + Tantivy BM25 RRF 混合重排，并支持可选 OpenAI/Ollama 兼容 `/embeddings` API 稠密语义向量重排（`tnexus.index.embeddingModel`）
- [x] **6.4 多根工作区（Multi-root Workspace）支持**：自动感知并索引所有打开的工作区文件夹，`list_dir` / `grep_search` / `search_codebase` / `read_file` / `edit_file` / `write_file` 与 `<ide_state>` 均完整支持多根工作区路由与文件夹前缀标识

---

## 7. 规则、长期记忆、自定义指令与 MCP 完整生态

- [x] **7.1 Rules 系统**：自动加载 `AGENTS.md`、`CLAUDE.md`、`.t-nexus/rules/*.md` 与 `.cursor/rules/*.mdc` 并注入 Agent System Prompt（上限 12KB 安全截断）
- [x] **7.2 Memories（长期记忆）**：支持在 `.t-nexus/memories.md` 持久化记录用户习惯与项目决策，自动注入 Agent System Prompt 并在 T-Nexus Settings 提供一键编辑入口
- [x] **7.3 Slash Commands（自定义斜杠命令）**：内置 `/review`、`/test`、`/fix`、`/explain`，并自动加载工作区 `.t-nexus/commands/*.md` 自定义斜杠命令
- [x] **7.4 Notepads**：全局 `~/.t-nexus/notepads/*.md` 可编辑上下文备忘录，支持在 T-Nexus Settings 一键打开并在多会话间通过 `@notepad:<name>` 复用
- [x] **7.5 MCP 完整协议支持**：在现有 Stdio Tools 基础上补齐 **Streamable HTTP / SSE 远程 MCP Server**（支持 `url`、自定义 Headers / Bearer OAuth 鉴权、`Mcp-Session-Id` 会话保持与 `resources/list` 探测）

---

## 8. Git & Code Review 深度集成

- [x] **8.1 一键生成 Commit Message**：在 Source Control 面板提供 `✨` 按钮，根据 Staged/Working Diff 自动生成 Conventional Commits 提交信息
- [x] **8.2 AI Code Review（Bugbot 风格）**：在 Source Control 面板提供一键审查按钮（`t-nexus.reviewChanges`），自动审查工作区 Git Diff 并在 Markdown 视图输出按严重度（`CRITICAL`/`HIGH`/`MEDIUM`/`LOW`）分级的问题与修复建议
- [x] **8.3 Merge Conflict 智能解决**：在 Git 合并冲突块（`<<<<<<<` / `=======` / `>>>>>>>`）上方自动显示 **Resolve with T-Nexus AI** CodeLens，一键融合双侧变更并支持 `Cmd+Z` 撤销

---

## 9. 多模型管理、路由与成本统计（`core-llm`）

- [x] **9.1 多 Provider 原生适配**：`core-llm` 原生直连 **Anthropic Messages API**（流式 `text_delta` / `thinking_delta` / `tool_use` + 529 退避重试）以及 OpenAI / **Google Gemini** / **DeepSeek** / **Ollama（本地）** / **OpenRouter**，并在 T-Nexus Settings 提供一键 Provider 预设填充
- [x] **9.2 多模型预设与 Composer 快捷切换器**：支持配置 `tnexus.llm.models` 预设并在 Composer 底部下拉框一键切换当前模型
- [x] **9.3 Auto 智能路由与故障转移（Fallback）**：支持 `tnexus.llm.fallbackModel` 备用模型配置，主模型限流或失败时 `core-llm` 自动无缝故障转移至备用模型
- [x] **9.4 Token 用量与成本统计**：Composer 底部实时展示当前会话估算 Token 数与参考费用（`~N tok · ~$0.xxxx`）
- [x] **9.5 网络代理与自定义请求头**：`core-llm` 与 T-Nexus Settings 支持 `tnexus.llm.proxyUrl`（HTTP/HTTPS/SOCKS5 代理）与 `tnexus.llm.extraHeaders` 自定义请求头

---

## 10. 多会话、并发与后台 Agent

- [x] **10.1 多会话持久化与历史管理**：对话自动持久化到工作区存储，支持 `+ New` 新建、历史列表切换与删除
- [x] **10.2 Git Worktree 并发 Agent**：提供 `t-nexus.createWorktree` 与 `t-nexus.mergeWorktree` 命令，在 `~/.t-nexus/worktrees/` 隔离创建独立 Git Worktree 窗口并行运行 Agent，完成后一键 Merge 并清理
- [x] **10.3 Subagents（子智能体委派）**：新增 `delegate_subagent` 内置工具，主 Agent 可派生隔离上下文的只读检索子智能体（最多 5 步）汇总子系统分析结论

---

## 11. 专属设置中心、隐私安全与独立 IDE 产品化

- [x] **11.1 专属图形化 T-Nexus Settings 面板**：点击右上角 `⚙` -> **T-Nexus Settings** 打开专属 Webview 设置中心（LLM Provider/API Key/预设模型、Auto-run、Tab 补全、MCP 配置与 Rules 快捷入口）
  - Models & API Keys（连通性测试 + 开关）
  - MCP Servers（实时在线状态、工具数量、启停/重连、快捷编辑 `mcp.json`）
  - Rules & Memories & Docs 管理
  - Features（Tab 补全、Auto-run 策略、索引进度与忽略规则、Privacy Mode）
- [x] **11.2 隐私模式与敏感信息脱敏（Privacy & Secret Redaction）**：零遥测承诺；`core-llm` 发送给外部 LLM 前自动检测并脱敏常见 API Key / GitHub Token / AWS Key / Slack Token / PEM 私钥
- [x] **11.3 配置一键迁移**：提供 `t-nexus.migrateFromCursor` 命令与设置页一键按钮，从 `~/.cursor/` 导入 `mcp.json` 与 `rules/` 到 `~/.t-nexus/`（零污染项目仓库）
- [x] **11.4 独立壳层固化与品牌化**：
  - [x] 将 `t-nexus-vscode` 的 `viewsExtensionPoint.ts`（`auxiliarybar` 右侧栏支持）补丁固化进 `scripts/setup-vscode-fork.sh`（`scripts/patch-vscode-auxiliarybar.mjs`）
  - [x] 专属 `T-Nexus IDE` 品牌图标（`branding/icon.svg` + `branding/icon.icns` macOS Dock 图标）与 Welcome 引导页（`t-nexus.openWelcome`）
  - [x] 支持「Install `t-nexus` command in PATH」命令行启动器（命令面板 `t-nexus.installCli`）
- [x] **11.5 多平台安装包与自动更新**：新增 `.github/workflows/release.yml` 多平台发布流水线、`scripts/package-dmg.sh` macOS `.dmg` 打包脚本与 `t-nexus.checkUpdates` 版本更新检查
