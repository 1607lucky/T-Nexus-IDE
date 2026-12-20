#!/usr/bin/env bash
# Assemble / update a standalone macOS T-Nexus IDE.app bundle with all branding,
# UI patches, built extension/webview, and release tnexus-daemon binary.
set -euo pipefail

APP_PATH="${1:-/Users/1607hi/data/mycode/VSCode-darwin-arm64/T-Nexus IDE.app}"
SIGN_IDENTITY="${TNEXUS_CODESIGN_IDENTITY:--}"
SKIP_SIGN="${TNEXUS_SKIP_CODESIGN:-0}"

if [ ! -d "$APP_PATH" ]; then
  echo "Error: App bundle not found at $APP_PATH" >&2
  exit 1
fi

EXT_DIR="$APP_PATH/Contents/Resources/app/extensions/t-nexus-ide"
mkdir -p "$EXT_DIR/dist" "$EXT_DIR/webview-dist" "$EXT_DIR/bin"

echo "==> Installing extension, webview UI, and tnexus-daemon"
node -e '
const fs = require("fs");
const pkg = JSON.parse(fs.readFileSync("packages/extension/package.json", "utf8"));
pkg.name = "extension";
fs.writeFileSync(process.argv[1], JSON.stringify(pkg, null, 2) + "\n");
' "$EXT_DIR/package.json"

cp -R packages/extension/dist/* "$EXT_DIR/dist/"
cp -R packages/webview-ui/dist/* "$EXT_DIR/webview-dist/"
if [ -f packages/extension/headless-agent.mjs ]; then
  cp packages/extension/headless-agent.mjs "$EXT_DIR/headless-agent.mjs"
fi
if [ -f target/release/tnexus-daemon ]; then
  cp target/release/tnexus-daemon "$EXT_DIR/bin/tnexus-daemon"
  chmod +x "$EXT_DIR/bin/tnexus-daemon"
fi

echo "==> Applying branding/product.json and stripping stale checksums"
node -e '
const fs = require("fs");
const prodPath = process.argv[1];
const prod = JSON.parse(fs.readFileSync(prodPath, "utf8"));
const brand = JSON.parse(fs.readFileSync("branding/product.json", "utf8"));
Object.assign(prod, brand);
delete prod.checksums;
fs.writeFileSync(prodPath, JSON.stringify(prod, null, "\t") + "\n");
' "$APP_PATH/Contents/Resources/app/product.json"

if [ -f branding/icon.icns ]; then
  ICON_NAME=$(/usr/libexec/PlistBuddy -c "Print :CFBundleIconFile" "$APP_PATH/Contents/Info.plist" 2>/dev/null || echo "Code.icns")
  case "$ICON_NAME" in *.icns) ;; *) ICON_NAME="${ICON_NAME}.icns" ;; esac
  cp branding/icon.icns "$APP_PATH/Contents/Resources/$ICON_NAME"
fi

CSS="$APP_PATH/Contents/Resources/app/out/vs/workbench/workbench.desktop.main.css"
MARKER="/* T-Nexus IDE: hide auxiliarybar close v2 */"
if [ -f "$CSS" ] && ! grep -q "$MARKER" "$CSS"; then
  printf '\n%s\n#workbench\\.parts\\.auxiliarybar .action-item:has(.codicon-close), #workbench\\.parts\\.auxiliarybar .action-label.codicon-close, #workbench\\.parts\\.auxiliarybar a[aria-label*="Hide Secondary Side Bar"] { display: none !important; }\n' "$MARKER" >> "$CSS"
fi

touch "$APP_PATH"
if [ "$SKIP_SIGN" != "1" ]; then
  echo "==> Signing app bundle with identity: $SIGN_IDENTITY"
  codesign --force --deep --sign "$SIGN_IDENTITY" "$APP_PATH"
fi
echo "==> T-Nexus IDE.app is ready at: $APP_PATH"
