# T-Nexus IDE

> **Open-source, 100% local AI-native IDE** — Standalone Web Workbench + Thick Rust Core Engine (`tnexus-daemon`), zero cloud backend, zero repository pollution, no VS Code dependency.

## Key Capabilities

- **Thick Rust Core Engine (`crates/`)**:
  - Multi-step autonomous **Agent / Ask / Plan / Debug / Manual / Chat / Custom** modes with streaming tool calls, reasoning/thinking blocks, context budget pruning, steer/queue, and `delegate_subagent`.
  - **AST-aware Hybrid Codebase Search** (`core-index`): `blake3` incremental indexing + Tantivy BM25 + embedded 256-dim cosine RRF reranker + optional OpenAI/Ollama `/embeddings` API dense semantic vectors.
  - **3-tier Fast Apply & Shadow Checkpoints** (`core-edit`, `core-checkpoint`): Atomic pre-edit snapshots stored cleanly under `~/.t-nexus/` (never polluting user Git repos), built-in file diff review, and file rollback that keeps the conversation.
  - **Direct Multi-Provider BYOK** (`core-llm`): Native Anthropic Messages API + OpenAI / Gemini / DeepSeek / Ollama / OpenRouter, multimodal image input, HTTP/SOCKS5 proxy, custom headers, secret redaction, and automatic `fallback_model` failover on `429`/`5xx`.
  - **MCP Client & Safe Execution** (`core-agent`, `core-pty`): Stdio + Streamable HTTP/SSE MCP servers, live MCP status probing, interactive `stdin_input` piping, ANSI stripping, listening port detection, and Human-in-the-Loop approval for high-risk commands.
- **Cursor-Aligned IDE Experience (`packages/`)**:
  - Right-side docked AI sidebar (`Cmd+I` / `Cmd+L` / `Cmd+K`), **multi-tab concurrent Agents**, floating Past Chats search popover, `@Files` / `@Folders` / `@Chats` / `@Commit` / `@Branch` / `@Symbols` / `@Git` / `@Terminal` / `@Diagnostics` / `@Docs` / `@Rules` / `@Notepads` mentions, `/` skills, and **简体中文 / English** UI switching. Local stand-ins exist for Agents Window, CLI prompt queue, and browser URL open; hosted Cloud Agents / Slack / SSO are out of scope for this local build.
  - `Cmd+K` / `Cmd+Shift+K` adds the current selection to a new Agent chat. Inline rewrite remains available from the command palette. Next Edit Prediction + Tab ghost-text completion + LSP auto-import, AI Commit Message, AI Code Review, Merge Conflict CodeLens, and Git Worktree parallel workspaces.

## Architecture

```text
Standalone Web Workbench (packages/web-ide + packages/webview-ui, React + Vite)
        │  Localhost HTTP / WebSocket -> core-web -> NDJSON-RPC 2.0
        ▼
tnexus-web + tnexus-daemon (Rust)
 ├── core-web        (localhost HTTP/WS host, sessions, settings, updates)
 ├── core-agent      (Agent / Plan / Debug loop, MCP stdio+HTTP, subagent, LSP self-heal)
 ├── core-llm        (OpenAI / Anthropic streaming, vision, embeddings, redaction, failover)
 ├── core-index      (AST chunker, Tantivy BM25 + vector RRF hybrid search)
 ├── core-edit       (3-tier Fast Apply engine)
 ├── core-checkpoint (Shadow snapshots & diff/rollback under ~/.t-nexus/)
 └── core-pty        (Cancellable command runner, stdin piping, ANSI & port parser)
```

## Quick Start (Development)

```bash
# 1. Install dependencies & verify all 9 quality gates
npm install
npm run fmt
npm run verify

# 2. Standalone Web IDE (self-contained, no VS Code runtime)
cargo build -p tnexus-daemon -p tnexus-web
npm run build:web
./target/debug/tnexus-web
# open http://127.0.0.1:3847

# 3. Optional: deploy a production web host bundle
./scripts/deploy-web.sh --dir ~/.t-nexus/web-app
```

## Web IDE Deployment, Update Check & Self-Upgrade

The standalone web host can be deployed into a portable directory with `tnexus-web`, `tnexus-daemon`, and `web-dist/`:

```bash
# Build release binaries + web UI, deploy to ~/.t-nexus/web-app and restart
./scripts/deploy-web.sh
./scripts/deploy-web.sh --dir /opt/t-nexus-web --skip-build --no-start
./scripts/deploy-web.sh --upgrade            # download latest GitHub release bundle, verify sha256, swap & restart
./scripts/deploy-web.sh --upgrade v0.2.0     # install a specific release tag
./scripts/deploy-web.sh --rollback           # restore the last deployed backup
```

In the Web IDE, open **Settings → 关于与更新** to check for updates, view release notes, download & SHA-256 verify the platform bundle, and apply/restart in place (portable deployments only; source checkouts can use `./scripts/deploy-web.sh --upgrade`). The release repository can be configured in **Settings → 通用与外观 → 更新发布仓库** (or via `TNEXUS_UPDATE_REPO`); auto-check runs at startup (once per 24h) and can be disabled there too.

Optional environment overrides: `TNEXUS_UPDATE_REPO` (default `1607lucky/T-Nexus-IDE`), `TNEXUS_UPDATE_API_BASE`, `TNEXUS_UPDATE_WEB_BASE`, `TNEXUS_UPDATE_DOWNLOAD_PREFIX`, `TNEXUS_INSTALL_DIR`, `TNEXUS_WEB_PORT`.

## Automated GitHub Actions Release

Run the one-command release script (bumps `Cargo.toml` + all `package.json` versions, runs all 9 quality gates, commits, tags `v*`, and pushes to trigger `.github/workflows/release.yml`):

```bash
./scripts/release.sh --dry-run          # auto-generate version & preview
./scripts/release.sh                    # auto-generate (0.1.0 if untagged, else patch +1)
./scripts/release.sh minor              # auto-bump minor (e.g. 0.1.0 -> 0.2.0)
./scripts/release.sh 1.0.0              # set explicit version
```

The pipeline runs all 9 quality gates, cross-compiles `tnexus-daemon` + `tnexus-web` for macOS (ARM64/x64), Linux (x64), and Windows (x64), generates SHA-256 checksums, and publishes a GitHub Release automatically. Portable release bundles include `bin/tnexus-web`, `bin/tnexus-daemon`, `web-dist/`, and `VERSION` for self-upgrade.

## Build Cache Hygiene

Rust debug builds are large; keep `target/` under control with:

```bash
./scripts/clean-build-cache.sh --time 3   # prune stale build artifacts (uses cargo-sweep if installed)
cargo clean                               # full clean when disk is tight
```

The dev profile uses `debug = "line-tables-only"` for workspace crates and `debug = 0` for dependencies to keep artifacts small while preserving useful backtraces.

## Storage & Zero Repo Pollution

All runtime state (indexes, checkpoints, worktrees, docs cache, notepads, global rules/memories/MCP config) lives under `~/.t-nexus/` — **T-Nexus IDE never creates `.t-nexus/` inside your Git repositories**.
