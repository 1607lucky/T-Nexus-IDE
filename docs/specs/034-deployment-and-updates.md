# Feature Spec: Deployment, Update Check & Self-Upgrade

- **Status**: Implemented
- **Owner**: Agent
- **Affected Crates / Packages**: `core-web`, `packages/web-ide`, `packages/extension`, `scripts`, `.github/workflows`

## 1. Goal & Non-Goals

- **Goal**:
  1. Provide a repeatable deployment layout and script for the standalone web host (`tnexus-web` + `tnexus-daemon` + `web-dist`).
  2. Provide in-app **Check for Updates** with semantic version comparison, release notes, platform asset selection, caching, and offline/rate-limit fallbacks.
  3. Support **self-upgrade**: download the platform bundle, verify SHA-256, stage it, then atomically swap the installed layout and restart the web host + daemon.
- **Non-Goals**: Cloud hosting/multi-tenant deployment, automatic code signing/notarization changes, or modifying the daemon JSON-RPC protocol.

## 2. Protocol & Public Interfaces

HTTP API on `tnexus-web` (localhost only, no RPC protocol change):

- `GET /api/update/status` -> `UpdateStatus`
- `POST /api/update/check` `{ "force": bool }` -> `UpdateCheckResult`
- `POST /api/update/download` `{ "version": string }` -> `UpdateDownloadResult`
- `POST /api/update/apply` `{ "version": string, "restart": bool }` -> `UpdateApplyResult`

Core types (`crates/core-web/src/update.rs`):

- `UpdateCheckResult { current_version, latest_version, has_update, release_url, published_at, notes, assets, platform_asset, checked_at, source }`
- `UpdateAsset { name, url, size, sha256_url }`
- `UpdateStatus { current_version, platform, install_dir, install_mode, can_self_upgrade, auto_check, last_checked_at, last_result, staged }`
- `StagedUpdate { version, asset_name, archive_path, staged_dir, staged_at, ready }`

Environment overrides: `TNEXUS_UPDATE_REPO`, `TNEXUS_UPDATE_API_BASE`, `TNEXUS_UPDATE_DOWNLOAD_PREFIX`, `TNEXUS_INSTALL_DIR`.

## 3. Module Decomposition

- `crates/core-web/src/update.rs`: version comparison, GitHub release fetch + redirect fallback, platform asset selection, state cache, download + SHA-256 verify, archive extraction, staged metadata.
- `crates/core-web/src/update_apply.rs`: portable install detection, generated detached apply script (Unix/Windows), backup/swap/restart.
- `crates/core-web/src/update_http.rs`: axum handlers.
- `crates/core-web/src/http.rs`: register routes; spawn startup auto-check loop; write web pid file.
- `crates/core-web/src/daemon.rs`: write daemon pid file when spawning.
- `crates/core-web/src/settings.rs`: add `auto_check_updates` (default true).
- `packages/web-ide/src/apiUpdate.ts`: typed fetch helpers.
- `packages/web-ide/src/UpdateTab.tsx`: Settings "关于与更新" pane (status, check, download, upgrade, release link).
- `packages/web-ide/src/SettingsModal.tsx`, `SettingsTabs.tsx`: wire tab and auto-check toggle.
- `packages/web-ide/src/useWorkbench.ts` + `hostBridge.ts`: listen for `ui/updateAvailable` and toast.
- `packages/extension/src/welcomePanel.ts`: real version, semver compare, platform asset selection.
- `scripts/deploy-web.sh`: local deploy, release upgrade, rollback, restart.
- `.github/workflows/release.yml`: portable bundle includes `bin/tnexus-web`, `web-dist/`, `VERSION`.
- `scripts/release.sh`: sync `packages/web-ide/package.json` version too.

## 4. Failure Modes, Cancellation & Security

- Update check uses 15s HTTP timeout; GitHub API 403/rate-limit falls back to `releases/latest` redirect parsing; failures are returned as structured errors, not panics.
- Downloads stream to `.part` files, enforce a size cap (512 MB), and verify `.sha256` when published; archive extraction runs into a versioned staging directory.
- Apply refuses non-portable development checkouts unless `TNEXUS_INSTALL_DIR` is explicitly set; existing install is backed up before swap and restored on failure; restart runs detached after current process exits.
- Update endpoints only accept versions/assets already returned by the release check; no arbitrary URLs are fetched.
- All new source files stay below the 400-line limit.

## 5. Test Plan

- Rust: semver ordering (v-prefix, prerelease, multi-digit), platform asset selection, auto-check default, staged path safety; `cargo test -p tnexus-web`.
- Frontend: typecheck + eslint + build; existing vitest suite.
- Scripts: `bash -n scripts/deploy-web.sh` and `--dry-run`; local temp-dir deploy smoke test.
- Full `./scripts/verify.sh` before completion.
