#!/usr/bin/env bash
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"
cargo build -p tnexus-daemon -p tnexus-web
npm --workspace=@t-nexus/web-ide run build
exec ./target/debug/tnexus-web
