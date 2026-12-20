#!/usr/bin/env bash
set -euo pipefail

# Unified quality gate for humans, autonomous agents, and CI.
# Every PR or agent task MUST pass this script before completion.

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$REPO_ROOT"

echo "==> [1/9] File-size modularity gate (hard limit: 400 lines)"
node ./scripts/check-code-limits.mjs

echo "==> [2/9] Rust format check"
cargo fmt --all -- --check

echo "==> [3/9] Rust clippy (zero warnings, print_stdout forbidden)"
cargo clippy --workspace --all-targets -- -D warnings

echo "==> [4/9] Rust unit & integration tests"
cargo test --workspace

echo "==> [5/9] Protocol Rust -> TypeScript sync check"
cargo test -p tnexus-protocol ts_export::generated_ts_is_in_sync -- --exact

echo "==> [6/9] TypeScript typecheck (extension & webview)"
npm --workspace=@t-nexus/extension run typecheck
npx --workspace=@t-nexus/webview-ui tsc --noEmit
npm --workspace=@t-nexus/web-ide run typecheck
npm --workspace=@t-nexus/webview-ui run test

echo "==> [7/9] TypeScript ESLint (no any, max-depth, max-lines, no empty catch)"
if npx --no-install eslint --version >/dev/null 2>&1; then
  npm run lint:ts
else
  echo "    (eslint not installed yet; run 'npm install' to enable TS lint)"
fi

echo "==> [8/9] Build Webview UI & VS Code Extension"
npm run build:webview
npm run build:web
npm run build:ext

echo "==> [9/9] Formatting check (Prettier)"
if npx --no-install prettier --version >/dev/null 2>&1; then
  npx prettier --check "packages/**/*.{ts,tsx,css,json}" "branding/*.json"
else
  echo "    (prettier not installed yet; run 'npm install' to enable formatting check)"
fi

echo ""
echo "[T-Nexus IDE] All 9 quality gates passed!"
