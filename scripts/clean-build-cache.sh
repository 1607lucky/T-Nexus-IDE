#!/usr/bin/env bash
# Prune stale Cargo build artifacts under target/ without removing the active build.
# Usage: ./scripts/clean-build-cache.sh [--time DAYS]
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

DAYS=3
while [ $# -gt 0 ]; do
  case "$1" in
    --time)
      DAYS="${2:?missing value for --time}"
      shift 2
      ;;
    -h|--help)
      echo "Usage: ./scripts/clean-build-cache.sh [--time DAYS]"
      exit 0
      ;;
    *)
      echo "Unknown argument: $1" >&2
      exit 1
      ;;
  esac
done

if ! [[ "$DAYS" =~ ^[0-9]+$ ]]; then
  echo "Error: --time expects a non-negative day count" >&2
  exit 1
fi

if pgrep -x cargo >/dev/null 2>&1 || pgrep -x rustc >/dev/null 2>&1; then
  echo "Cargo/rustc build is running; skipping cache cleanup."
  exit 0
fi

if [ ! -d target ]; then
  echo "No target/ directory; nothing to clean."
  exit 0
fi

size_kb() { du -sk target | awk '{print $1}'; }
before="$(size_kb)"

if command -v cargo-sweep >/dev/null 2>&1; then
  cargo sweep --time "$DAYS"
else
  if [ -d target/debug/build ]; then
    find target/debug/build -mindepth 2 -maxdepth 2 -type d -mtime +"$DAYS" -prune -exec rm -rf {} +
  fi
  if [ -d target/debug/incremental ]; then
    find target/debug/incremental -mindepth 1 -maxdepth 1 -type d -mtime +"$DAYS" -exec rm -rf {} +
  fi
fi

after="$(size_kb)"
freed=$((before - after))
if [ "$freed" -lt 0 ]; then
  freed=0
fi
echo "Build cache cleanup finished (older than ${DAYS}d): freed $((freed / 1024)) MiB; target/ now $((after / 1024)) MiB."
