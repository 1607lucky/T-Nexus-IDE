# T-Nexus IDE

**T-Nexus IDE** is an open-source, AI-native IDE built on a **VS Code shell + Rust Core Engine** architecture (Apache-2.0 / MIT).

## Architecture

- **`crates/` (Rust Core Engine)**
  - `core-daemon`: Async NDJSON-RPC 2.0 daemon (`tnexus-daemon`) over stdio
  - `core-protocol`: Shared JSON-RPC 2.0 request/response/notification schemas
  - `core-llm`: OpenAI-compatible streaming client (OpenAI, DeepSeek, Ollama, vLLM)
  - `core-index`: Local codebase indexing & hybrid search (Stage 2)
  - `core-agent`: Agent loop, tool calling & MCP client (Stage 3)
  - `core-edit`: Fast Apply & edit history tracking (Stage 3-4)
  - `core-checkpoint`: Shadow workspace snapshot & rollback (Stage 3)
  - `core-pty`: Cross-platform PTY command execution (Stage 3)
- **`packages/extension`**: Built-in VS Code bridge extension (spawns & communicates with `tnexus-daemon`)
- **`packages/webview-ui`**: React + Vite sidebar Agent UI
- **`branding/product.json`**: Product configuration template for the `t-nexus-vscode` fork (Open VSX + isolated `.t-nexus` data directory)

## Quick Start (Local Development)

### 1. Prerequisites
- **Rust stable**: `rustup default stable`
- **Node.js 20+**: already installed (`npm`)

### 2. Install & Build
```bash
# Install Node workspace dependencies
npm install

# Build Webview UI + VS Code Extension
npm run build:webview
npm run build:ext

# Build Rust Core Daemon
cargo build -p tnexus-daemon
```

### 3. Debug in VS Code (Zero VS Code Recompile Needed!)
1. Open this repository in VS Code.
2. Press **F5** (`Run T-Nexus IDE Extension`).
3. In the Extension Development Host window, open the **T-Nexus IDE** icon in the Activity Bar.
4. Send a message (works out of the box in built-in `mock` mode, or configure `tnexus.llm.baseUrl`, `tnexus.llm.apiKey`, and `tnexus.llm.model` in Settings for OpenAI / DeepSeek / Ollama).
5. Run Command Palette -> `T-Nexus IDE: Check Rust Core Daemon Health` to verify the Rust Core IPC link.
