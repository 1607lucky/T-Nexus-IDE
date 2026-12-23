#!/usr/bin/env bash
# Automated official release script for T-Nexus IDE.
# Usage:
#   ./scripts/release.sh                  # auto-generate next version (0.1.0 if untagged, else patch +1)
#   ./scripts/release.sh patch|minor|major # auto-bump semver segment from latest tag/package.json
#   ./scripts/release.sh 0.2.0            # set explicit version (with or without leading 'v')
#   ./scripts/release.sh [arg] --dry-run  # preview without mutating files, git, or pushing
#   ./scripts/release.sh [arg] --local-mac # also build & upload macOS bundle from this Mac
set -euo pipefail

ARG=""
DRY_RUN=0
LOCAL_MAC=0
for token in "$@"; do
  if [ "$token" = "--dry-run" ]; then
    DRY_RUN=1
  elif [ "$token" = "--local-mac" ]; then
    LOCAL_MAC=1
  elif [ -z "$ARG" ]; then
    ARG="$token"
  fi
done

resolve_version() {
  local input="$1"
  local latest_tag
  latest_tag=$(git tag --list 'v*' --sort=-v:refname | head -n 1 || true)
  local current_ver
  current_ver=$(node -e 'console.log(JSON.parse(require("fs").readFileSync("package.json","utf8")).version)')
  local base="${latest_tag#v}"
  if [ -z "$base" ]; then
    base="$current_ver"
  fi

  case "$input" in
    ""|auto)
      if [ -z "$latest_tag" ]; then
        echo "$base"
      else
        bump_semver "$base" patch
      fi
      ;;
    patch|minor|major)
      bump_semver "$base" "$input"
      ;;
    *)
      echo "${input#v}"
      ;;
  esac
}

bump_semver() {
  node -e '
  const [ver, kind] = process.argv.slice(1);
  const m = ver.match(/^(\d+)\.(\d+)\.(\d+)/);
  if (!m) { console.error("Cannot parse base version:", ver); process.exit(1); }
  let [maj, min, pat] = m.slice(1).map(Number);
  if (kind === "major") { maj += 1; min = 0; pat = 0; }
  else if (kind === "minor") { min += 1; pat = 0; }
  else { pat += 1; }
  console.log(`${maj}.${min}.${pat}`);
  ' "$1" "$2"
}

VERSION="$(resolve_version "$ARG")"
TAG="v${VERSION}"

if ! [[ "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+([.-][0-9A-Za-z.-]+)?$ ]]; then
  echo "Error: Invalid semver version '$VERSION' (expected e.g. 0.1.0, patch, minor, major)" >&2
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

echo "==> Preparing T-Nexus IDE release $TAG (mode=${ARG:-auto}, dry_run=$DRY_RUN)"

if [ "$DRY_RUN" = "1" ]; then
  echo "[dry-run] Resolved version: $VERSION (tag: $TAG)"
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
  "packages/webview-ui/package.json",
  "packages/web-ide/package.json",
  "packages/shared-protocol/package.json",
];
for (const file of jsonFiles) {
  if (!fs.existsSync(file)) continue;
  const data = JSON.parse(fs.readFileSync(file, "utf8"));
  data.version = ver;
  for (const depKey of ["dependencies", "devDependencies"]) {
    if (data[depKey] && data[depKey]["@t-nexus/shared-protocol"]) {
      data[depKey]["@t-nexus/shared-protocol"] = ver;
    }
  }
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + "\n");
}
const lockPath = "package-lock.json";
if (fs.existsSync(lockPath)) {
  const lock = JSON.parse(fs.readFileSync(lockPath, "utf8"));
  lock.version = ver;
  if (lock.packages && lock.packages[""]) {
    lock.packages[""].version = ver;
  }
  for (const file of jsonFiles) {
    if (file === "package.json") continue;
    const key = file.replace(/\/package\.json$/, "");
    const entry = lock.packages && lock.packages[key];
    if (!entry) continue;
    entry.version = ver;
    for (const depKey of ["dependencies", "devDependencies"]) {
      if (entry[depKey] && entry[depKey]["@t-nexus/shared-protocol"]) {
        entry[depKey]["@t-nexus/shared-protocol"] = ver;
      }
    }
  }
  fs.writeFileSync(lockPath, JSON.stringify(lock, null, 2) + "\n");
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
  git add Cargo.toml Cargo.lock package.json package-lock.json packages/*/package.json 2>/dev/null || git add -A
  git commit -m "chore(release): $TAG"
fi
git tag -a "$TAG" -m "Release $TAG"

echo "==> [4/4] Pushing branch and tag $TAG to origin (triggers GitHub Actions Release)"
if git remote get-url origin >/dev/null 2>&1; then
  git push origin HEAD
  git push origin "$TAG"
  echo "==> Release $TAG pushed! Watch GitHub Actions for multi-platform builds."
  if [ "$LOCAL_MAC" = "1" ] && [ "$(uname -s)" = "Darwin" ]; then
    echo "==> Building & uploading local macOS bundle for $TAG"
    ./scripts/release-mac-local.sh --tag "$TAG" --upload || true
  fi
else
  echo "Warning: No 'origin' remote configured. Tag '$TAG' created locally."
  echo "Run: git remote add origin <repo-url> && git push -u origin HEAD && git push origin $TAG"
fi
if [ -x scripts/clean-build-cache.sh ]; then
  ./scripts/clean-build-cache.sh --time 1 || true
fi
