import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { WebSettings } from './api';
import {
  applyUpdate,
  checkForUpdates,
  downloadUpdate,
  getUpdateStatus,
  UpdateCheckResult,
  UpdateStatus,
} from './apiUpdate';
import { ToggleSwitch } from './ToggleSwitch';

interface UpdateTabProps {
  form?: WebSettings;
  onPatch?: (patch: Partial<WebSettings>) => void;
  onNotify?: (message: string, kind?: 'info' | 'success' | 'error') => void;
}

export const UpdateTab: React.FC<UpdateTabProps> = ({ form, onPatch, onNotify }) => {
  const [status, setStatus] = useState<UpdateStatus | null>(null);
  const [result, setResult] = useState<UpdateCheckResult | null>(null);
  const [checking, setChecking] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [applying, setApplying] = useState(false);
  const [progress, setProgress] = useState<[number, number] | null>(null);
  const [restarting, setRestarting] = useState(false);
  const [error, setError] = useState('');
  const pollRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (pollRef.current !== null) {
        window.clearInterval(pollRef.current);
        pollRef.current = null;
      }
    },
    []
  );

  const refresh = useCallback(async () => {
    const next = await getUpdateStatus();
    setStatus(next);
    setResult((prev) => prev ?? next.lastResult ?? null);
  }, []);

  useEffect(() => {
    void refresh().catch((err: unknown) => setError(errText(err)));
  }, [refresh]);

  const handleCheck = async () => {
    setChecking(true);
    setError('');
    try {
      const res = await checkForUpdates(true);
      setResult(res);
      await refresh();
      if (res.hasUpdate) {
        onNotify?.(`发现新版本 ${res.latestVersion}`, 'info');
      } else {
        onNotify?.('当前已是最新版本', 'success');
      }
    } catch (err: unknown) {
      setError(errText(err));
    } finally {
      setChecking(false);
    }
  };

  const handleDownload = async () => {
    if (!result) {
      return;
    }
    setDownloading(true);
    setError('');
    // Poll /api/update/status for live progress while the download runs.
    if (pollRef.current !== null) {
      window.clearInterval(pollRef.current);
    }
    pollRef.current = window.setInterval(() => {
      void getUpdateStatus()
        .then((s) => setProgress(s.downloadProgress ?? null))
        .catch(() => undefined);
    }, 400);
    try {
      const res = await downloadUpdate(result.latestVersion);
      setProgress(null);
      await refresh();
      onNotify?.(`已下载并校验 v${res.version}`, 'success');
    } catch (err: unknown) {
      setError(errText(err));
    } finally {
      if (pollRef.current !== null) {
        window.clearInterval(pollRef.current);
        pollRef.current = null;
      }
      setProgress(null);
      setDownloading(false);
    }
  };

  const handleApply = async () => {
    if (!result) {
      return;
    }
    setApplying(true);
    setError('');
    try {
      const res = await applyUpdate(result.latestVersion, true);
      onNotify?.(res.message, 'success');
      if (res.restarting) {
        setRestarting(true);
        void waitForRestart();
      } else {
        setApplying(false);
      }
    } catch (err: unknown) {
      setError(errText(err));
      setApplying(false);
    }
  };

  const stagedReady = Boolean(
    result &&
    status?.staged &&
    status.staged.version === result.latestVersion &&
    status.staged.ready
  );
  const busy = checking || downloading || applying || restarting;

  return (
    <div className="tn-settings-pane">
      {form && onPatch && (
        <div className="tn-section">
          <h3 className="tn-section-title">自动更新</h3>
          <div className="tn-section-rows">
            <div className="tn-row">
              <div className="tn-row-text">
                <span className="tn-row-title">启动时自动检查更新</span>
                <span className="tn-row-desc">每 24 小时最多检查一次</span>
              </div>
              <div className="tn-row-control">
                <ToggleSwitch
                  checked={form.auto_check_updates}
                  label="启动时自动检查更新"
                  onChange={(next) => onPatch({ auto_check_updates: next })}
                />
              </div>
            </div>
          </div>
        </div>
      )}
      {error && <div className="tn-alert-error">{error}</div>}
      <div className="tn-update-card">
        <div className="tn-update-row">
          <span className="tn-field-label">当前版本</span>
          <strong>v{status?.currentVersion ?? '...'}</strong>
        </div>
        <div className="tn-update-row">
          <span className="tn-field-label">平台 / 模式</span>
          <span>
            {status?.platform ?? '-'} · {status?.installMode ?? '-'}
          </span>
        </div>
        {status?.installDir && (
          <div className="tn-update-row">
            <span className="tn-field-label">安装目录</span>
            <code className="tn-update-path">{status.installDir}</code>
          </div>
        )}
        <div className="tn-test-row">
          <button
            type="button"
            className="tn-btn-primary"
            onClick={() => void handleCheck()}
            disabled={busy}
          >
            {checking ? '正在检查更新...' : '检查更新'}
          </button>
          {status?.lastCheckedAt && (
            <span className="tn-update-muted">上次检查：{formatTime(status.lastCheckedAt)}</span>
          )}
        </div>
      </div>

      {result && (
        <div className="tn-update-card">
          <div className="tn-update-head">
            {result.hasUpdate ? (
              <strong className="tn-status-ok">发现新版本 {result.latestVersion}</strong>
            ) : (
              <strong className="tn-status-ok">当前已是最新版本</strong>
            )}
            <span className="tn-update-muted">当前 v{result.currentVersion}</span>
          </div>
          {result.publishedAt && (
            <div className="tn-update-muted">发布时间：{result.publishedAt}</div>
          )}
          {result.notes && <pre className="tn-update-notes">{result.notes}</pre>}
          {result.hasUpdate && (
            <div className="tn-update-actions">
              {result.platformAsset ? (
                <span className="tn-update-muted">
                  平台包：{result.platformAsset.name}
                  {result.platformAsset.size ? ` (${formatSize(result.platformAsset.size)})` : ''}
                </span>
              ) : (
                <span className="tn-status-err">当前平台没有可用的便携升级包</span>
              )}
              {result.platformAsset && !stagedReady && (
                <div className="tn-update-download">
                  <button
                    type="button"
                    className="tn-btn-subtle"
                    onClick={() => void handleDownload()}
                    disabled={busy}
                  >
                    {downloading ? '正在下载并校验...' : '下载更新'}
                  </button>
                  {downloading && progress && progress[1] > 0 && (
                    <div
                      className="tn-update-progress"
                      role="progressbar"
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={Math.min(100, Math.round((progress[0] / progress[1]) * 100))}
                    >
                      <div
                        className="tn-update-progress-fill"
                        style={{
                          width: `${Math.min(100, Math.round((progress[0] / progress[1]) * 100))}%`,
                        }}
                      />
                      <span className="tn-update-progress-text">
                        {formatSize(progress[0])} / {formatSize(progress[1])} ·{' '}
                        {Math.min(100, Math.round((progress[0] / progress[1]) * 100))}%
                      </span>
                    </div>
                  )}
                  {downloading && !progress && <span className="tn-update-muted">连接中…</span>}
                </div>
              )}
              {stagedReady && (
                <button
                  type="button"
                  className="tn-btn-primary"
                  onClick={() => void handleApply()}
                  disabled={busy || !status?.canSelfUpgrade}
                  title={
                    status?.canSelfUpgrade
                      ? ''
                      : '当前为开发模式，请使用 ./scripts/deploy-web.sh --upgrade'
                  }
                >
                  {applying || restarting ? '正在升级并重启...' : '立即升级并重启'}
                </button>
              )}
              {result.releaseUrl && (
                <button
                  type="button"
                  className="tn-btn-subtle"
                  onClick={() => window.open(result.releaseUrl, '_blank', 'noopener,noreferrer')}
                >
                  打开 Release 页面
                </button>
              )}
            </div>
          )}
          {result.hasUpdate && stagedReady && !status?.canSelfUpgrade && (
            <div className="tn-update-muted">
              当前为开发/源码模式，无法原地替换；请执行 ./scripts/deploy-web.sh --upgrade
            </div>
          )}
          {result.source !== 'github-api' && (
            <div className="tn-update-muted">
              GitHub API 暂不可用（如触发限流），已通过 Release 页面解析版本信息。
            </div>
          )}
        </div>
      )}

      {status?.staged && !stagedReady && (
        <div className="tn-update-muted">
          已暂存 v{status.staged.version} 升级包（{status.staged.assetName}）。
        </div>
      )}
    </div>
  );
};

function errText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

async function waitForRestart(): Promise<void> {
  await sleep(1500);
  for (let i = 0; i < 40; i += 1) {
    try {
      const res = await fetch('/api/health', { cache: 'no-store' });
      if (res.ok) {
        window.location.reload();
        return;
      }
    } catch {
      // service restarting
    }
    await sleep(500);
  }
  window.location.reload();
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function formatTime(ms: number): string {
  try {
    return new Date(ms).toLocaleString();
  } catch {
    return String(ms);
  }
}

function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
