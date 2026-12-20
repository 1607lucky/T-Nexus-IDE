#!/usr/bin/env bash
# Deploy or upgrade the standalone T-Nexus Web IDE host.
# Usage:
#   ./scripts/deploy-web.sh                      # build release binaries + web UI, deploy and restart
#   ./scripts/deploy-web.sh --skip-build         # deploy existing build artifacts
#   ./scripts/deploy-web.sh --dir DIR --no-start # deploy to custom directory without starting
#   ./scripts/deploy-web.sh --upgrade [version]  # download latest (or given) release bundle, verify, swap, restart
#   ./scripts/deploy-web.sh --rollback           # restore last backup and restart
#   ./scripts/deploy-web.sh ... --dry-run        # preview actions only
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

DEPLOY_DIR="${TNEXUS_DEPLOY_DIR:-$HOME/.t-nexus/web-app}"
VERSION_ARG=""
MODE="deploy"
SKIP_BUILD=0
NO_START=0
DRY_RUN=0
TMP_DIR=""
REPO="${TNEXUS_UPDATE_REPO:-1607lucky/T-Nexus-IDE}"
DOWNLOAD_PREFIX="${TNEXUS_UPDATE_DOWNLOAD_PREFIX:-}"

while [ $# -gt 0 ]; do
  case "$1" in
    --dir)
      DEPLOY_DIR="$2"
      shift 2
      ;;
    --skip-build)
      SKIP_BUILD=1
      shift
      ;;
    --no-start)
      NO_START=1
      shift
      ;;
    --dry-run)
      DRY_RUN=1
      shift
      ;;
    --upgrade)
      MODE="upgrade"
      shift
      if [ $# -gt 0 ] && [ "${1#--}" = "$1" ]; then
        VERSION_ARG="$1"
        shift
      fi
      ;;
    --rollback)
      MODE="rollback"
      shift
      ;;
    -h|--help)
      sed -n '2,10p' "$0"
      exit 0
      ;;
    *)
      echo "Unknown argument: $1" >&2
      exit 1
      ;;
  esac
done

detect_platform() {
  local os arch
  os="$(uname -s)"
  arch="$(uname -m)"
  case "$os:$arch" in
    Darwin:arm64) echo "darwin-arm64" ;;
    Darwin:x86_64) echo "darwin-x64" ;;
    Linux:x86_64) echo "linux-x64" ;;
    Linux:aarch64|Linux:arm64) echo "linux-arm64" ;;
    *) echo "unsupported" ;;
  esac
}

PLATFORM="$(detect_platform)"
if [ "$PLATFORM" = "unsupported" ]; then
  echo "Error: unsupported platform $(uname -s)/$(uname -m); use the in-app updater or run from Windows/Linux bash." >&2
  exit 1
fi

ensure_home() {
  mkdir -p "$HOME/.t-nexus"
}

stop_running() {
  if [ "$DRY_RUN" = "1" ]; then
    echo "[dry-run] Would stop running tnexus-web / tnexus-daemon from $DEPLOY_DIR"
    return
  fi
  local pid_file pid cmd killed
  killed=0
  for pid_file in "$HOME/.t-nexus/web.pid" "$HOME/.t-nexus/web-daemon.pid"; do
    if [ -f "$pid_file" ]; then
      pid="$(cat "$pid_file" 2>/dev/null || true)"
      cmd="$(ps -p "${pid:-0}" -o command= 2>/dev/null || true)"
      case "$cmd" in
        *"$DEPLOY_DIR"*)
          kill "$pid" 2>/dev/null || true
          rm -f "$pid_file"
          killed=1
          ;;
      esac
    fi
  done
  pkill -f "$DEPLOY_DIR/bin/tnexus-web" 2>/dev/null || true
  pkill -f "$DEPLOY_DIR/bin/tnexus-daemon" 2>/dev/null || true
  if [ "$killed" = "1" ]; then
    rm -f "$HOME/.t-nexus/web-daemon.port"
  fi
  sleep 0.4
}

start_app() {
  if [ "$DRY_RUN" = "1" ] || [ "$NO_START" = "1" ]; then
    echo "[skip-start] $DEPLOY_DIR/bin/tnexus-web"
    return
  fi
  ensure_home
  (
    cd "$DEPLOY_DIR"
    TNEXUS_WEB_DIST="$DEPLOY_DIR/web-dist" nohup "$DEPLOY_DIR/bin/tnexus-web" \
      >> "$HOME/.t-nexus/web.log" 2>&1 &
    echo $! > "$HOME/.t-nexus/web.pid"
  )
  local port="${TNEXUS_WEB_PORT:-3847}"
  for _ in $(seq 1 50); do
    if curl -fsS "http://127.0.0.1:${port}/api/health" >/dev/null 2>&1; then
      echo "==> Web IDE is running at http://127.0.0.1:${port}"
      return
    fi
    sleep 0.2
  done
  echo "Warning: web host did not answer /api/health on port ${port}; check ~/.t-nexus/web.log" >&2
}

swap_in() {
  local new_dir="$1"
  local backup="${DEPLOY_DIR}.backup"
  if [ "$DRY_RUN" = "1" ]; then
    echo "[dry-run] Would swap $new_dir -> $DEPLOY_DIR (backup: $backup)"
    return
  fi
  stop_running
  rm -rf "$backup"
  if [ -d "$DEPLOY_DIR" ]; then
    mv "$DEPLOY_DIR" "$backup"
  fi
  if mv "$new_dir" "$DEPLOY_DIR"; then
    echo "==> Deployed to $DEPLOY_DIR (backup: $backup)"
  else
    echo "Error: swap failed; restoring backup" >&2
    if [ -d "$backup" ] && [ ! -d "$DEPLOY_DIR" ]; then
      mv "$backup" "$DEPLOY_DIR"
    fi
    exit 1
  fi
}

write_meta() {
  local dir="$1"
  local version="$2"
  local source="$3"
  printf '%s\n' "$version" > "$dir/VERSION"
  node -e '
    const fs = require("fs");
    const [dir, version, source, platform] = process.argv.slice(1);
    fs.writeFileSync(`${dir}/deploy.json`, JSON.stringify({
      version,
      source,
      platform,
      deployedAt: new Date().toISOString(),
    }, null, 2) + "\n");
  ' "$dir" "$version" "$source" "$PLATFORM"
}

deploy_local() {
  local version
  version="$(node -p 'JSON.parse(require("fs").readFileSync("package.json","utf8")).version')"
  if [ "$SKIP_BUILD" != "1" ]; then
    echo "==> Building release tnexus-web, tnexus-daemon and web UI"
    cargo build --release -p tnexus-web -p tnexus-daemon
    npm run build:web
  fi
  for bin in target/release/tnexus-web target/release/tnexus-daemon; do
    if [ ! -f "$bin" ]; then
      echo "Error: missing $bin; run without --skip-build" >&2
      exit 1
    fi
  done
  if [ ! -f packages/web-ide/dist/index.html ]; then
    echo "Error: missing packages/web-ide/dist; run npm run build:web" >&2
    exit 1
  fi
  local stage="${DEPLOY_DIR}.new.$$"
  if [ "$DRY_RUN" = "1" ]; then
    echo "[dry-run] Would deploy local build v$version ($PLATFORM) -> $DEPLOY_DIR"
    swap_in "$stage"
    start_app
    return
  fi
  mkdir -p "$stage/bin" "$stage/web-dist"
  cp target/release/tnexus-web "$stage/bin/"
  cp target/release/tnexus-daemon "$stage/bin/"
  chmod +x "$stage/bin/tnexus-web" "$stage/bin/tnexus-daemon"
  cp -R packages/web-ide/dist/. "$stage/web-dist/"
  write_meta "$stage" "$version" "local"
  swap_in "$stage"
  start_app
}

resolve_latest_tag() {
  if [ -n "$VERSION_ARG" ]; then
    case "$VERSION_ARG" in
      v*) echo "$VERSION_ARG" ;;
      *) echo "v$VERSION_ARG" ;;
    esac
    return
  fi
  local tag
  tag="$(curl -fsSL -H 'User-Agent: T-Nexus-IDE-Deploy' \
    "https://api.github.com/repos/${REPO}/releases/latest" 2>/dev/null \
    | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{console.log(JSON.parse(s).tag_name||"")}catch{console.log("")}})' || true)"
  if [ -z "$tag" ]; then
    tag="$(curl -fsSL -o /dev/null -w '%{url_effective}' \
      "https://github.com/${REPO}/releases/latest" 2>/dev/null | sed -n 's#.*/releases/tag/##p' || true)"
  fi
  if [ -z "$tag" ]; then
    echo "Error: can not determine latest release tag for $REPO" >&2
    exit 1
  fi
  echo "$tag"
}

upgrade_release() {
  local tag version asset url
  tag="$(resolve_latest_tag)"
  version="${tag#v}"
  asset="t-nexus-ide-${PLATFORM}.tar.gz"
  url="https://github.com/${REPO}/releases/download/${tag}/${asset}"
  if [ -n "$DOWNLOAD_PREFIX" ]; then
    url="${DOWNLOAD_PREFIX%/}/${url}"
  fi
  local tmp
  tmp="$(mktemp -d "${TMPDIR:-/tmp}/tnexus-upgrade.XXXXXX")"
  TMP_DIR="$tmp"
  trap 'rm -rf "${TMP_DIR:-}"' EXIT
  echo "==> Downloading $asset ($tag)"
  if [ "$DRY_RUN" = "1" ]; then
    echo "[dry-run] Would download $url, verify .sha256, extract, deploy to $DEPLOY_DIR"
    swap_in "$DEPLOY_DIR.new.$$"
    start_app
    return
  fi
  curl -fL --retry 3 --connect-timeout 15 -H 'User-Agent: T-Nexus-IDE-Deploy' \
    -o "$tmp/$asset" "$url"
  local sha_url="${url}.sha256"
  if curl -fsSL --connect-timeout 15 -H 'User-Agent: T-Nexus-IDE-Deploy' \
    -o "$tmp/expected.sha256" "$sha_url" 2>/dev/null; then
    local expected actual
    expected="$(awk '{print tolower($1)}' "$tmp/expected.sha256" | head -n 1)"
    actual="$(shasum -a 256 "$tmp/$asset" | awk '{print tolower($1)}')"
    if [ "$expected" != "$actual" ]; then
      echo "Error: SHA-256 mismatch for $asset" >&2
      exit 1
    fi
    echo "==> SHA-256 verified"
  else
    echo "Warning: checksum file unavailable; skipping verification" >&2
  fi
  tar -xzf "$tmp/$asset" -C "$tmp"
  local extracted
  extracted="$(find "$tmp" -mindepth 1 -maxdepth 1 -type d ! -name '.*' | head -n 1)"
  if [ -z "$extracted" ] || [ ! -f "$extracted/bin/tnexus-web" ] || [ ! -f "$extracted/bin/tnexus-daemon" ]; then
    echo "Error: release bundle is missing bin/tnexus-web or bin/tnexus-daemon" >&2
    exit 1
  fi
  local stage="${DEPLOY_DIR}.new.$$"
  rm -rf "$stage"
  mkdir -p "$stage"
  cp -R "$extracted/." "$stage/"
  if [ ! -d "$stage/web-dist" ] && [ -d "$stage/webview-dist" ]; then
    echo "Warning: bundle has no web-dist; web UI may be unavailable" >&2
  fi
  write_meta "$stage" "$version" "release:$tag"
  swap_in "$stage"
  start_app
}

rollback() {
  local backup="${DEPLOY_DIR}.backup"
  if [ ! -d "$backup" ]; then
    echo "Error: no backup found at $backup" >&2
    exit 1
  fi
  if [ "$DRY_RUN" = "1" ]; then
    echo "[dry-run] Would restore $backup -> $DEPLOY_DIR and restart"
    return
  fi
  stop_running
  rm -rf "${DEPLOY_DIR}.failed"
  if [ -d "$DEPLOY_DIR" ]; then
    mv "$DEPLOY_DIR" "${DEPLOY_DIR}.failed"
  fi
  mv "$backup" "$DEPLOY_DIR"
  echo "==> Rolled back to $DEPLOY_DIR"
  start_app
}

case "$MODE" in
  deploy) deploy_local ;;
  upgrade) upgrade_release ;;
  rollback) rollback ;;
esac
