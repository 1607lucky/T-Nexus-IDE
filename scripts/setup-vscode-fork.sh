#!/usr/bin/env bash
set -euo pipefail

# Setup & brand a standalone T-Nexus IDE build from an official stable VS Code release tag.
# Usage: ./scripts/setup-vscode-fork.sh [VSCODE_TAG] [TARGET_DIR]

VSCODE_TAG="${1:-1.96.4}"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
TARGET_DIR="${2:-$REPO_ROOT/../t-nexus-vscode}"

echo "[T-Nexus IDE] Building Rust Core Daemon + Extension + Webview..."
(cd "$REPO_ROOT" && npm run build:all)

if [ ! -d "$TARGET_DIR/.git" ]; then
  echo "[T-Nexus IDE] Shallow cloning microsoft/vscode tag ${VSCODE_TAG} into ${TARGET_DIR}..."
  git clone --depth 1 --branch "$VSCODE_TAG" https://github.com/microsoft/vscode.git "$TARGET_DIR"
else
  echo "[T-Nexus IDE] Using existing VS Code fork at ${TARGET_DIR}"
fi

echo "[T-Nexus IDE] Applying branding/product.json..."
node "$SCRIPT_DIR/merge-product-json.mjs" "$TARGET_DIR/product.json" "$REPO_ROOT/branding/product.json"

echo "[T-Nexus IDE] Patching VS Code workbench for right-side auxiliarybar extension views..."
node "$SCRIPT_DIR/patch-vscode-auxiliarybar.mjs" "$TARGET_DIR/src/vs/workbench/api/browser/viewsExtensionPoint.ts"

EXT_DEST="$TARGET_DIR/extensions/t-nexus-ide"
echo "[T-Nexus IDE] Injecting built-in extension + Webview + Rust daemon into ${EXT_DEST}..."
rm -rf "$EXT_DEST"
mkdir -p "$EXT_DEST/dist" "$EXT_DEST/bin" "$EXT_DEST/../webview-ui"

cp "$REPO_ROOT/packages/extension/package.json" "$EXT_DEST/"
# VS Code's vsce rejects npm scoped names (e.g. @t-nexus/extension) when bundling built-in extensions.
node -e 'const fs=require("fs"); const p=process.argv[1]; const j=JSON.parse(fs.readFileSync(p,"utf8")); j.name="extension"; fs.writeFileSync(p, JSON.stringify(j,null,2)+"\n");' "$EXT_DEST/package.json"
cp -R "$REPO_ROOT/packages/extension/dist/." "$EXT_DEST/dist/"
cp -R "$REPO_ROOT/packages/webview-ui/dist" "$EXT_DEST/webview-dist"

BIN_EXT=""
if [[ "${OSTYPE:-}" == msys* || "${OSTYPE:-}" == cygwin* ]]; then
  BIN_EXT=".exe"
fi
cp "$REPO_ROOT/target/release/tnexus-daemon${BIN_EXT}" "$EXT_DEST/bin/"

echo "[T-Nexus IDE] Done! Next steps to package desktop installers:"
echo "  cd \"$TARGET_DIR\""
echo "  npm ci"
echo "  npm run gulp vscode-darwin-arm64-min   # macOS Apple Silicon"
echo "  npm run gulp vscode-win32-x64-min      # Windows x64"
echo "  npm run gulp vscode-linux-x64-min      # Linux x64"
