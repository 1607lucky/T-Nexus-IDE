#!/usr/bin/env bash
# Build and package official macOS release bundles locally on this Mac,
# with optional direct upload to GitHub Releases.
#
# Usage:
#   ./scripts/release-mac-local.sh                       # build for current Mac arch (arm64/x64)
#   ./scripts/release-mac-local.sh --arch both           # build both darwin-arm64 and darwin-x64
#   ./scripts/release-mac-local.sh --upload              # build and upload to GitHub Release (needs gh or GITHUB_TOKEN)
#   ./scripts/release-mac-local.sh --tag v0.1.14 --upload
#   ./scripts/release-mac-local.sh --skip-web            # reuse existing packages/web-ide/dist
#   ./scripts/release-mac-local.sh --dry-run             # preview actions only
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

if [ "$(uname -s)" != "Darwin" ]; then
  echo "Error: scripts/release-mac-local.sh must be run on macOS." >&2
  exit 1
fi

ARCH_MODE="host"
TAG=""
UPLOAD=0
SKIP_WEB=0
DRY_RUN=0
REPO="${TNEXUS_UPDATE_REPO:-1607lucky/T-Nexus-IDE}"

while [ $# -gt 0 ]; do
  case "$1" in
    --arch)
      ARCH_MODE="${2:-}"
      shift 2
      ;;
    --both)
      ARCH_MODE="both"
      shift
      ;;
    --tag)
      TAG="${2:-}"
      shift 2
      ;;
    --upload)
      UPLOAD=1
      shift
      ;;
    --skip-web)
      SKIP_WEB=1
      shift
      ;;
    --dry-run)
      DRY_RUN=1
      shift
      ;;
    -h|--help)
      sed -n '2,12p' "$0"
      exit 0
      ;;
    *)
      echo "Unknown argument: $1" >&2
      exit 1
      ;;
  esac
done

VERSION="$(node -p 'JSON.parse(require("fs").readFileSync("package.json","utf8")).version')"
if [ -z "$TAG" ]; then
  TAG="$(git describe --tags --exact-match 2>/dev/null || echo "v${VERSION}")"
fi

HOST_ARCH="$(uname -m)"
declare -a TARGET_PAIRS=()
case "$ARCH_MODE" in
  host)
    if [ "$HOST_ARCH" = "arm64" ]; then
      TARGET_PAIRS=("aarch64-apple-darwin:darwin-arm64")
    else
      TARGET_PAIRS=("x86_64-apple-darwin:darwin-x64")
    fi
    ;;
  arm64|aarch64)
    TARGET_PAIRS=("aarch64-apple-darwin:darwin-arm64")
    ;;
  x64|x86_64|intel)
    TARGET_PAIRS=("x86_64-apple-darwin:darwin-x64")
    ;;
  both|all)
    TARGET_PAIRS=(
      "aarch64-apple-darwin:darwin-arm64"
      "x86_64-apple-darwin:darwin-x64"
    )
    ;;
  *)
    echo "Error: invalid --arch '$ARCH_MODE' (expected host, arm64, x64, or both)" >&2
    exit 1
    ;;
esac

echo "==> Local macOS release build (version=$VERSION, tag=$TAG, targets=${TARGET_PAIRS[*]})"

if [ "$DRY_RUN" = "1" ]; then
  echo "[dry-run] Would build web UI (skip_web=$SKIP_WEB)"
  for pair in "${TARGET_PAIRS[@]}"; do
    target="${pair%%:*}"
    plat="${pair##*:}"
    echo "[dry-run] Would build release for $target -> dist-release/t-nexus-ide-${plat}.tar.gz (+ .sha256)"
  done
  if [ "$UPLOAD" = "1" ]; then
    echo "[dry-run] Would upload artifacts to GitHub Release $REPO@$TAG"
  fi
  exit 0
fi

if [ "$SKIP_WEB" != "1" ]; then
  echo "==> [1/3] Building Web IDE frontend"
  npm run build:web
elif [ ! -f packages/web-ide/dist/index.html ]; then
  echo "Error: packages/web-ide/dist/index.html missing; run without --skip-web" >&2
  exit 1
fi

rm -rf release-stage
mkdir -p dist-release release-stage
declare -a ARTIFACTS=()

HOST_TARGET="$(if [ "$HOST_ARCH" = "arm64" ]; then echo "aarch64-apple-darwin"; else echo "x86_64-apple-darwin"; fi)"

echo "==> [2/3] Building & packaging macOS release bundle(s)"
for pair in "${TARGET_PAIRS[@]}"; do
  target="${pair%%:*}"
  plat="${pair##*:}"

  if [ "$target" = "$HOST_TARGET" ]; then
    echo "--> Compiling tnexus-daemon & tnexus-web ($target, host release cache)"
    cargo build --release -p tnexus-daemon -p tnexus-web
    bin_dir="target/release"
  else
    if ! rustup target list --installed | grep -qx "$target"; then
      echo "--> Installing missing Rust target: $target"
      rustup target add "$target"
    fi
    echo "--> Compiling tnexus-daemon & tnexus-web ($target)"
    cargo build --release --target "$target" -p tnexus-daemon -p tnexus-web
    bin_dir="target/${target}/release"
  fi

  stage="release-stage/t-nexus-ide-${plat}"
  rm -rf "$stage"
  mkdir -p "$stage/bin" "$stage/web-dist"
  cp -R packages/web-ide/dist/. "$stage/web-dist/"
  cp "${bin_dir}/tnexus-daemon" "$stage/bin/"
  cp "${bin_dir}/tnexus-web" "$stage/bin/"
  chmod +x "$stage/bin/tnexus-daemon" "$stage/bin/tnexus-web"
  printf '%s\n' "$VERSION" > "$stage/VERSION"

  archive="dist-release/t-nexus-ide-${plat}.tar.gz"
  sha_file="${archive}.sha256"
  tar -czf "$archive" -C release-stage "t-nexus-ide-${plat}"
  shasum -a 256 "$archive" > "$sha_file"
  ARTIFACTS+=("$archive" "$sha_file")
  echo "    Packed: $archive ($(du -h "$archive" | awk '{print $1}'))"
done

rm -rf release-stage

upload_via_curl() {
  local token="$1"
  local rel_json release_id upload_url
  rel_json="$(curl -fsSL \
    -H "Authorization: Bearer ${token}" \
    -H "Accept: application/vnd.github+json" \
    "https://api.github.com/repos/${REPO}/releases/tags/${TAG}" 2>/dev/null || true)"
  release_id="$(printf '%s' "$rel_json" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{console.log(JSON.parse(s).id||"")}catch{console.log("")}})')"

  if [ -z "$release_id" ]; then
    echo "--> Creating GitHub Release $TAG in $REPO"
    rel_json="$(curl -fsSL -X POST \
      -H "Authorization: Bearer ${token}" \
      -H "Accept: application/vnd.github+json" \
      "https://api.github.com/repos/${REPO}/releases" \
      -d "{\"tag_name\":\"${TAG}\",\"name\":\"${TAG}\",\"generate_release_notes\":true}")"
    release_id="$(printf '%s' "$rel_json" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{console.log(JSON.parse(s).id||"")}catch{console.log("")}})')"
  fi
  if [ -z "$release_id" ]; then
    echo "Error: failed to resolve or create GitHub Release for $TAG" >&2
    exit 1
  fi

  for file in "${ARTIFACTS[@]}"; do
    local name existing_id
    name="$(basename "$file")"
    existing_id="$(printf '%s' "$rel_json" | node -e '
      let s=""; process.stdin.on("data",d=>s+=d).on("end",()=>{
        try {
          const assets = JSON.parse(s).assets || [];
          const hit = assets.find(a => a.name === process.argv[1]);
          console.log(hit ? hit.id : "");
        } catch { console.log(""); }
      });
    ' "$name")"
    if [ -n "$existing_id" ]; then
      curl -fsSL -X DELETE \
        -H "Authorization: Bearer ${token}" \
        -H "Accept: application/vnd.github+json" \
        "https://api.github.com/repos/${REPO}/releases/assets/${existing_id}" >/dev/null
    fi
    upload_url="https://uploads.github.com/repos/${REPO}/releases/${release_id}/assets?name=${name}"
    echo "--> Uploading $name"
    curl -fsSL -X POST \
      -H "Authorization: Bearer ${token}" \
      -H "Content-Type: application/octet-stream" \
      --data-binary "@${file}" \
      "$upload_url" >/dev/null
  done
}

if [ "$UPLOAD" = "1" ]; then
  echo "==> [3/3] Uploading macOS artifacts to GitHub Release $REPO@$TAG"
  if command -v gh >/dev/null 2>&1; then
    if ! gh release view "$TAG" --repo "$REPO" >/dev/null 2>&1; then
      gh release create "$TAG" --repo "$REPO" --title "$TAG" --generate-notes
    fi
    gh release upload "$TAG" --repo "$REPO" --clobber "${ARTIFACTS[@]}"
    echo "==> Uploaded via gh CLI to $REPO@$TAG"
  elif [ -n "${GITHUB_TOKEN:-${GH_TOKEN:-}}" ]; then
    upload_via_curl "${GITHUB_TOKEN:-${GH_TOKEN:-}}"
    echo "==> Uploaded via GitHub API to $REPO@$TAG"
  else
    echo "Warning: neither 'gh' CLI nor GITHUB_TOKEN/GH_TOKEN is available; skipped upload." >&2
    echo "To upload manually, install gh (brew install gh && gh auth login) or export GITHUB_TOKEN=... and re-run with --upload." >&2
    exit 1
  fi
else
  echo "==> [3/3] Done! Artifacts ready in dist-release/:"
  for file in "${ARTIFACTS[@]}"; do
    echo "    - $file"
  done
fi
