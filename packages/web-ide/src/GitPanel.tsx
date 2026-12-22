import React, { useCallback, useEffect, useState } from 'react';
import {
  checkoutGit,
  commitGit,
  execQuickCommand,
  getGitDiff,
  getGitStatus,
  GitStatusInfo,
  mergeWorktree,
  QuickExecResult,
} from './apiExtra';
import type { FileDiffData } from './DiffModal';
import { RefreshIcon } from './Icons';

interface GitPanelProps {
  rootPath: string;
  onOpenDiff: (diff: FileDiffData) => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

export const GitPanel: React.FC<GitPanelProps> = ({ rootPath, onOpenDiff, onNotify }) => {
  const [status, setStatus] = useState<GitStatusInfo | null>(null);
  const [loading, setLoading] = useState(false);
  const [commitMsg, setCommitMsg] = useState('');
  const [committing, setCommitting] = useState(false);
  const [newBranch, setNewBranch] = useState('');
  const [showNewBranch, setShowNewBranch] = useState(false);
  const [merging, setMerging] = useState(false);

  const refresh = useCallback(async () => {
    if (!rootPath) {
      setStatus(null);
      return;
    }
    setLoading(true);
    try {
      setStatus(await getGitStatus(rootPath));
    } catch {
      setStatus(null);
    } finally {
      setLoading(false);
    }
  }, [rootPath]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const openFileDiff = async (path: string) => {
    try {
      const data = await getGitDiff(path, rootPath);
      onOpenDiff({
        checkpointId: '',
        filePath: data.file_path,
        original: data.original,
        modified: data.modified,
      });
    } catch (err: unknown) {
      onNotify(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  const handleCommit = async () => {
    if (!commitMsg.trim()) {
      return;
    }
    setCommitting(true);
    try {
      const res = await commitGit(commitMsg.trim(), rootPath);
      setStatus(res.status);
      setCommitMsg('');
      onNotify(`已提交：${res.summary}`, 'success');
    } catch (err: unknown) {
      onNotify(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      setCommitting(false);
    }
  };

  const handleBranchChange = async (branch: string, create = false) => {
    try {
      const next = await checkoutGit(branch, create, rootPath);
      setStatus(next);
      setShowNewBranch(false);
      setNewBranch('');
      onNotify(`已切换到分支 ${next.branch}`, 'success');
    } catch (err: unknown) {
      onNotify(err instanceof Error ? err.message : String(err), 'error');
    }
  };

  if (!rootPath) {
    return null;
  }

  return (
    <section className="tn-insp-section">
      <div className="tn-insp-title">
        <span>Git 仓库</span>
        <button
          type="button"
          className="tn-link-btn"
          disabled={loading}
          onClick={() => void refresh()}
        >
          <RefreshIcon size={11} />
          <span>{loading ? '刷新中' : '刷新'}</span>
        </button>
      </div>
      {!status?.is_repo ? (
        <div className="tn-insp-empty">当前目录不是 Git 仓库。</div>
      ) : (
        <div className="tn-git-box">
          <div className="tn-git-branch-row">
            <select
              className="tn-git-select"
              value={status.branch}
              onChange={(e) => void handleBranchChange(e.target.value, false)}
            >
              {status.branches.map((b) => (
                <option key={b} value={b}>
                  {b}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="tn-mini-btn"
              onClick={() => setShowNewBranch((v) => !v)}
            >
              + 分支
            </button>
          </div>
          {status.is_worktree && (
            <button
              type="button"
              className="tn-btn-subtle tn-btn-block"
              disabled={merging}
              onClick={() => {
                setMerging(true);
                void mergeWorktree(rootPath)
                  .then((r) => onNotify(r.summary, 'success'))
                  .catch((err: unknown) =>
                    onNotify(err instanceof Error ? err.message : String(err), 'error')
                  )
                  .finally(() => setMerging(false));
              }}
            >
              {merging ? '合并中...' : '合并当前 Worktree 分支回主仓库'}
            </button>
          )}
          {showNewBranch && (
            <div className="tn-git-inline-row">
              <input
                value={newBranch}
                placeholder="新分支名称"
                onChange={(e) => setNewBranch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || e.keyCode === 229) {
                    return;
                  }
                  if (e.key === 'Enter' && newBranch.trim()) {
                    void handleBranchChange(newBranch.trim(), true);
                  }
                }}
              />
              <button
                type="button"
                className="tn-mini-btn"
                disabled={!newBranch.trim()}
                onClick={() => void handleBranchChange(newBranch.trim(), true)}
              >
                创建
              </button>
            </div>
          )}
          {status.files.length === 0 ? (
            <div className="tn-insp-empty">工作区干净，暂无未提交改动。</div>
          ) : (
            <>
              <div className="tn-git-files">
                {status.files.map((f) => (
                  <button
                    key={f.path}
                    type="button"
                    className="tn-git-file-row"
                    title="查看 Git Diff"
                    onClick={() => void openFileDiff(f.path)}
                  >
                    <span className={`tn-git-badge st-${f.status === '?' ? 'U' : f.status}`}>
                      {f.status}
                    </span>
                    <span className="tn-truncate">{f.path}</span>
                  </button>
                ))}
              </div>
              <div className="tn-git-commit-row">
                <input
                  value={commitMsg}
                  placeholder="输入提交说明..."
                  onChange={(e) => setCommitMsg(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing || e.keyCode === 229) {
                      return;
                    }
                    if (e.key === 'Enter' && commitMsg.trim() && !committing) {
                      void handleCommit();
                    }
                  }}
                />
                <button
                  type="button"
                  className="tn-btn-primary tn-git-commit-btn"
                  disabled={!commitMsg.trim() || committing}
                  onClick={() => void handleCommit()}
                >
                  {committing ? '提交中' : '提交'}
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </section>
  );
};

export const QuickRunnerSection: React.FC<{ rootPath: string }> = ({ rootPath }) => {
  const [cmd, setCmd] = useState('');
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<QuickExecResult | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    setResult(null);
    setError('');
  }, [rootPath]);

  if (!rootPath) {
    return null;
  }

  const run = async () => {
    if (!cmd.trim() || running) {
      return;
    }
    setRunning(true);
    setError('');
    try {
      setResult(await execQuickCommand(cmd.trim(), rootPath));
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
    }
  };

  return (
    <section className="tn-insp-section">
      <div className="tn-insp-title">
        <span>快捷终端</span>
        {result && (
          <span className="tn-muted-count">
            exit {result.exit_code} · {result.duration_ms}ms
          </span>
        )}
      </div>
      <div className="tn-git-inline-row">
        <input
          value={cmd}
          placeholder="在项目目录执行命令（如 git status）"
          onChange={(e) => setCmd(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) {
              return;
            }
            if (e.key === 'Enter') {
              void run();
            }
          }}
        />
        <button
          type="button"
          className="tn-mini-btn"
          disabled={!cmd.trim() || running}
          onClick={() => void run()}
        >
          {running ? '执行中' : '运行'}
        </button>
      </div>
      {error && <div className="tn-alert-error">{error}</div>}
      {result && (
        <pre className="tn-runner-out">
          {[result.stdout.trim(), result.stderr.trim()].filter(Boolean).join('\n') || '(无输出)'}
        </pre>
      )}
    </section>
  );
};
