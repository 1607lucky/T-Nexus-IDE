import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BackgroundJob,
  clearFinishedJobs,
  killBackgroundJob,
  listBackgroundJobs,
  sendBackgroundJobStdin,
} from './apiExtra';
import { BackgroundJobCard } from './BackgroundJobCard';
import { ChevronDownIcon } from './Icons';

type JobFilter = 'all' | 'running' | 'ended';

export const RunningTasksPill: React.FC<{
  runningSessions?: { id: string; title: string }[];
  onSelectSession?: (id: string) => void;
}> = ({ runningSessions = [], onSelectSession }) => {
  const [open, setOpen] = useState(false);
  const [jobs, setJobs] = useState<BackgroundJob[]>([]);
  const [expandedJobId, setExpandedJobId] = useState<string | null>(null);
  const [killingIds, setKillingIds] = useState<Record<string, boolean>>({});
  const [clearing, setClearing] = useState(false);
  const [filter, setFilter] = useState<JobFilter>('all');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const rootRef = useRef<HTMLDivElement>(null);
  const fetchSeqRef = useRef(0);

  const fetchJobs = useCallback(() => {
    if (document.hidden) {
      return;
    }
    const seq = ++fetchSeqRef.current;
    void listBackgroundJobs()
      .then((res) => {
        if (seq === fetchSeqRef.current) {
          setJobs(res.jobs ?? []);
        }
      })
      .catch(() => undefined);
  }, []);

  const sortedJobs = useMemo(
    () =>
      [...jobs].sort((a, b) => {
        if (a.running !== b.running) {
          return a.running ? -1 : 1;
        }
        return b.started_at_ms - a.started_at_ms;
      }),
    [jobs]
  );

  const runningJobs = useMemo(() => sortedJobs.filter((j) => j.running), [sortedJobs]);
  const endedCount = sortedJobs.length - runningJobs.length;
  const showFilter = runningJobs.length > 0 && endedCount > 0;
  const activeFilter: JobFilter = showFilter ? filter : 'all';
  const visibleJobs = useMemo(() => {
    if (activeFilter === 'running') {
      return runningJobs;
    }
    if (activeFilter === 'ended') {
      return sortedJobs.filter((j) => !j.running);
    }
    return sortedJobs;
  }, [activeFilter, runningJobs, sortedJobs]);

  const totalRunning = runningJobs.length + runningSessions.length;
  const pollMs = open || totalRunning > 0 ? 2500 : 10000;

  useEffect(() => {
    fetchJobs();
    const timer = window.setInterval(() => {
      setNowMs(Date.now());
      fetchJobs();
    }, pollMs);
    const onVisible = () => {
      if (!document.hidden) {
        setNowMs(Date.now());
        fetchJobs();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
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
    const seq = ++fetchSeqRef.current;
    setKillingIds((prev) => ({ ...prev, [jobId]: true }));
    try {
      const res = await killBackgroundJob(jobId);
      if (seq === fetchSeqRef.current) {
        setJobs(res.jobs ?? []);
      }
    } catch {
      fetchJobs();
    } finally {
      setKillingIds((prev) => {
        const next = { ...prev };
        delete next[jobId];
        return next;
      });
    }
  };

  const handleSendStdin = async (jobId: string, input: string) => {
    await sendBackgroundJobStdin(jobId, `${input}\n`);
    fetchJobs();
  };

  const handleClearEnded = async () => {
    if (clearing || endedCount === 0) {
      return;
    }
    const seq = ++fetchSeqRef.current;
    setClearing(true);
    try {
      const res = await clearFinishedJobs();
      const nextJobs = res.jobs ?? [];
      if (seq === fetchSeqRef.current) {
        setJobs(nextJobs);
        setExpandedJobId((cur) => (nextJobs.some((j) => j.id === cur) ? cur : null));
        setFilter('all');
        if (nextJobs.length === 0 && runningSessions.length === 0) {
          setOpen(false);
        }
      }
    } catch {
      fetchJobs();
    } finally {
      setClearing(false);
    }
  };

  return (
    <div className="tn-tasks-wrap" ref={rootRef}>
      <button
        type="button"
        className={`tn-tasks-pill${totalRunning === 0 ? ' idle' : ''}${open ? ' open' : ''}`}
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen((v) => !v)}
        title="查看运行中的会话与托管后台进程"
      >
        <span className={`tn-tasks-dot${totalRunning === 0 ? ' stopped' : ''}`} />
        <span className="tn-tasks-pill-text">
          {totalRunning > 0 ? `${totalRunning} 个运行中` : `托管任务 · ${jobs.length}`}
        </span>
        <ChevronDownIcon size={12} className={`tn-tasks-chevron${open ? ' open' : ''}`} />
      </button>

      {open && (
        <div
          className="tn-tasks-popover tn-tasks-popover-wide"
          role="dialog"
          aria-label="托管任务面板"
        >
          <div className="tn-tasks-pop-head">
            <div className="tn-tasks-head-left">
              <span className="tn-tasks-head-title">托管任务</span>
              <span className={`tn-tasks-head-badge${totalRunning > 0 ? ' live' : ''}`}>
                {totalRunning > 0 ? `${totalRunning} 运行中` : '全部已结束'}
              </span>
            </div>
            <div className="tn-tasks-head-right">
              {showFilter && (
                <div className="tn-tasks-filter" role="tablist" aria-label="任务筛选">
                  {(
                    [
                      ['all', `全部 ${sortedJobs.length}`],
                      ['running', `运行中 ${runningJobs.length}`],
                      ['ended', `已结束 ${endedCount}`],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      role="tab"
                      aria-selected={activeFilter === key}
                      className={`tn-tasks-filter-btn${activeFilter === key ? ' active' : ''}`}
                      onClick={() => setFilter(key)}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}
              {endedCount > 0 && (
                <button
                  type="button"
                  className="tn-job-copy-btn"
                  disabled={clearing}
                  title="清除所有已结束的后台进程记录"
                  onClick={() => void handleClearEnded()}
                >
                  {clearing ? '清除中…' : '清除已结束'}
                </button>
              )}
            </div>
          </div>

          <div className="tn-tasks-list">
            {runningSessions.length > 0 && activeFilter !== 'ended' && (
              <div className="tn-tasks-group">
                <div className="tn-tasks-group-label">AI 会话</div>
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
                        <span className="tn-job-badge running">AI 运行中</span>
                      </div>
                      <div className="tn-task-meta">
                        <span>点击切换到该会话</span>
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            )}

            {visibleJobs.length > 0 && (
              <div className="tn-tasks-group">
                {runningSessions.length > 0 && activeFilter !== 'ended' && (
                  <div className="tn-tasks-group-label">托管进程</div>
                )}
                {visibleJobs.map((job) => (
                  <BackgroundJobCard
                    key={job.id}
                    job={job}
                    nowMs={nowMs}
                    expanded={expandedJobId === job.id}
                    killing={Boolean(killingIds[job.id])}
                    onToggleExpand={() =>
                      setExpandedJobId(expandedJobId === job.id ? null : job.id)
                    }
                    onKill={() => void handleKill(job.id)}
                    onSendStdin={(input) => handleSendStdin(job.id, input)}
                  />
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
