import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BackgroundJob,
  killBackgroundJob,
  listBackgroundJobs,
  sendBackgroundJobStdin,
} from './apiExtra';

export const RunningTasksPill: React.FC<{
  runningSessions?: { id: string; title: string }[];
  onSelectSession?: (id: string) => void;
}> = ({ runningSessions = [], onSelectSession }) => {
  const [open, setOpen] = useState(false);
  const [jobs, setJobs] = useState<BackgroundJob[]>([]);
  const [expandedJobId, setExpandedJobId] = useState<string | null>(null);
  const [stdinDraft, setStdinDraft] = useState('');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const rootRef = useRef<HTMLDivElement>(null);

  const fetchJobs = useCallback(() => {
    if (document.hidden) {
      return;
    }
    void listBackgroundJobs()
      .then((res) => setJobs(res.jobs ?? []))
      .catch(() => undefined);
  }, []);

  const runningJobs = useMemo(() => jobs.filter((j) => j.running), [jobs]);
  const totalRunning = runningJobs.length + runningSessions.length;
  const pollMs = open || totalRunning > 0 ? 2500 : 10000;

  useEffect(() => {
    fetchJobs();
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
      fetchJobs();
    }, pollMs);
    return () => window.clearInterval(timer);
  }, [fetchJobs, pollMs]);

  useEffect(() => {
    if (!open) {
      return;
    }
    fetchJobs();
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open, fetchJobs]);

  if (jobs.length === 0 && runningSessions.length === 0) {
    return null;
  }

  const handleKill = async (jobId: string) => {
    try {
      const res = await killBackgroundJob(jobId);
      setJobs(res.jobs ?? []);
    } catch {
      fetchJobs();
    }
  };

  const handleSendStdin = async (jobId: string) => {
    if (!stdinDraft) {
      return;
    }
    try {
      await sendBackgroundJobStdin(jobId, `${stdinDraft}\n`);
      setStdinDraft('');
      fetchJobs();
    } catch {
      fetchJobs();
    }
  };

  return (
    <div className="tn-tasks-wrap" ref={rootRef}>
      <button
        type="button"
        className={`tn-tasks-pill${totalRunning === 0 ? ' idle' : ''}${open ? ' open' : ''}`}
        onClick={() => setOpen((v) => !v)}
        title="查看运行中的任务与后台进程"
      >
        {totalRunning > 0 && <span className="tn-tasks-dot" />}
        <span>
          {totalRunning > 0 ? `${totalRunning} 个任务运行中` : `后台任务 (${jobs.length})`}
        </span>
      </button>

      {open && (
        <div className="tn-tasks-popover tn-tasks-popover-wide" role="dialog" aria-label="后台任务">
          <div className="tn-tasks-pop-head">
            <span>
              运行中任务（{totalRunning} 个）· 后台进程（{runningJobs.length} 个）
            </span>
          </div>

          <div className="tn-tasks-list">
            {runningSessions.map((session) => (
              <button
                key={session.id}
                type="button"
                className="tn-task-row tn-task-session"
                onClick={() => {
                  onSelectSession?.(session.id);
                  setOpen(false);
                }}
              >
                <div className="tn-task-main">
                  <div className="tn-task-top">
                    <span className="tn-tasks-dot" />
                    <strong className="tn-truncate">{session.title || '新对话'}</strong>
                    <span className="tn-task-time">AI 运行中</span>
                  </div>
                  <div className="tn-task-meta">
                    <span>{session.id}</span>
                  </div>
                </div>
              </button>
            ))}
            {jobs.map((job) => {
              const expanded = expandedJobId === job.id;
              const secs = Math.max(0, Math.floor((nowMs - job.started_at_ms) / 1000));
              const folder = job.cwd.split('/').filter(Boolean).pop() || job.cwd;
              return (
                <div key={job.id} className="tn-job-card">
                  <div className="tn-task-row">
                    <div className="tn-task-main">
                      <div className="tn-task-top">
                        <span className={`tn-tasks-dot${job.running ? '' : ' stopped'}`} />
                        <strong className="tn-truncate" title={job.command}>
                          {job.command}
                        </strong>
                        <span className="tn-task-time">
                          {job.running
                            ? formatDuration(secs)
                            : job.exit_code === -1
                              ? '已停止'
                              : `exit ${job.exit_code ?? 0}`}
                        </span>
                      </div>
                      <div className="tn-task-meta">
                        <span className="tn-task-target">{folder}</span>
                        <span>{job.id}</span>
                        {job.pid ? <span>PID {job.pid}</span> : null}
                      </div>
                    </div>
                    <div className="tn-ext-actions">
                      <button
                        type="button"
                        className="tn-mini-btn"
                        onClick={() => setExpandedJobId(expanded ? null : job.id)}
                      >
                        {expanded ? '收起日志' : '日志'}
                      </button>
                      {job.running && (
                        <button
                          type="button"
                          className="tn-mini-btn"
                          onClick={() => void handleKill(job.id)}
                        >
                          停止
                        </button>
                      )}
                    </div>
                  </div>
                  {expanded && (
                    <div className="tn-job-log-wrap">
                      <pre className="tn-runner-out">{job.output.trim() || '(暂无日志输出)'}</pre>
                      {job.running && (
                        <div className="tn-git-inline-row">
                          <input
                            value={stdinDraft}
                            placeholder="向后台进程发送标准输入（回车发送）"
                            onChange={(e) => setStdinDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.nativeEvent.isComposing || e.keyCode === 229) {
                                return;
                              }
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                void handleSendStdin(job.id);
                              }
                            }}
                          />
                          <button
                            type="button"
                            className="tn-mini-btn"
                            onClick={() => void handleSendStdin(job.id)}
                          >
                            发送
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};

function formatDuration(secs: number): string {
  if (secs < 60) {
    return `${secs}s`;
  }
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  return `${m}m ${s}s`;
}
