#!/usr/bin/env bash
set -euo pipefail

APP_PATH="${1:-/Users/1607hi/data/mycode/VSCode-darwin-arm64/T-Nexus IDE.app}"
OUT_DMG="${2:-dist/T-Nexus-IDE-darwin-arm64.dmg}"

if [ ! -d "$APP_PATH" ]; then
  echo "Error: App bundle not found at $APP_PATH" >&2
  exit 1
fi

mkdir -p "$(dirname "$OUT_DMG")"
rm -f "$OUT_DMG"

hdiutil create -volname "T-Nexus IDE" -srcfolder "$APP_PATH" -ov -format UDZO "$OUT_DMG"
shasum -a 256 "$OUT_DMG" > "${OUT_DMG}.sha256"
echo "Created $OUT_DMG and ${OUT_DMG}.sha256"
