#!/usr/bin/env bash
# Automated official release script for T-Nexus IDE.
# Usage:
#   ./scripts/release.sh 0.1.0            # bump versions, verify 9 gates, tag v0.1.0, push to GitHub Actions
#   ./scripts/release.sh v0.1.0 --dry-run # preview steps without mutating git or pushing
set -euo pipefail

RAW_VER="${1:-}"
DRY_RUN=0
if [ "${2:-}" = "--dry-run" ] || [ "${1:-}" = "--dry-run" ]; then
  DRY_RUN=1
fi

if [ -z "$RAW_VER" ] || [ "$RAW_VER" = "--dry-run" ]; then
  echo "Usage: ./scripts/release.sh <version> [--dry-run]" >&2
  echo "Example: ./scripts/release.sh 0.1.0" >&2
  exit 1
fi

VERSION="${RAW_VER#v}"
TAG="v${VERSION}"

if ! [[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+([.-][0-9A-Za-z.-]+)?$ ]]; then
  echo "Error: Invalid semver version '$VERSION' (expected e.g. 0.1.0 or 0.2.0-rc.1)" >&2
  exit 1
fi

if [ "$DRY_RUN" = "0" ] && [ -n "$(git status --porcelain)" ]; then
  echo "Error: Working tree is not clean. Commit or stash changes before releasing." >&2
  exit 1
fi

if git rev-parse "$TAG" >/dev/null 2>&1; then
  echo "Error: Git tag '$TAG' already exists locally." >&2
  exit 1
fi

echo "==> Preparing T-Nexus IDE release $TAG (dry_run=$DRY_RUN)"

if [ "$DRY_RUN" = "1" ]; then
  echo "[dry-run] Would bump version -> $VERSION in Cargo.toml & package.json files"
  echo "[dry-run] Would run: npm run fmt && npm run verify"
  echo "[dry-run] Would commit: chore(release): $TAG"
  echo "[dry-run] Would tag & push: git tag -a $TAG && git push origin HEAD && git push origin $TAG"
  exit 0
fi

echo "==> [1/4] Syncing version $VERSION across Cargo.toml and npm packages"
node -e '
const fs = require("fs");
const ver = process.argv[1];
const jsonFiles = [
  "package.json",
  "packages/extension/package.json",
  "packages/webview-ui/package.json",
  "packages/shared-protocol/package.json",
];
for (const file of jsonFiles) {
  if (!fs.existsSync(file)) continue;
  const data = JSON.parse(fs.readFileSync(file, "utf8"));
  data.version = ver;
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + "\n");
}
const cargo = fs.readFileSync("Cargo.toml", "utf8");
const updated = cargo.replace(/^(\[workspace\.package\]\nversion\s*=\s*")[^"]+(")/m, `$1${ver}$2`);
fs.writeFileSync("Cargo.toml", updated);
' "$VERSION"

echo "==> [2/4] Running formatting and all 9 quality gates"
npm run fmt
npm run verify

echo "==> [3/4] Committing release bump and creating tag $TAG"
if [ -n "$(git status --porcelain)" ]; then
  git add Cargo.toml Cargo.lock package.json packages/*/package.json 2>/dev/null || git add -A
  git commit -m "chore(release): $TAG"
fi
git tag -a "$TAG" -m "Release $TAG"

echo "==> [4/4] Pushing branch and tag $TAG to origin (triggers GitHub Actions Release)"
if git remote get-url origin >/dev/null 2>&1; then
  git push origin HEAD
  git push origin "$TAG"
  echo "==> Release $TAG pushed! Watch GitHub Actions for multi-platform builds & DMG."
else
  echo "Warning: No 'origin' remote configured. Tag '$TAG' created locally."
  echo "Run: git remote add origin <repo-url> && git push -u origin HEAD && git push origin $TAG"
fi
