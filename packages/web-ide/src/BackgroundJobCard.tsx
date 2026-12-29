import React, { useEffect, useRef, useState } from 'react';
import { BackgroundJob } from './apiExtra';

interface BackgroundJobCardProps {
  job: BackgroundJob;
  nowMs: number;
  expanded: boolean;
  killing: boolean;
  onToggleExpand: () => void;
  onKill: () => void;
  onSendStdin: (input: string) => Promise<void>;
}

export const BackgroundJobCard: React.FC<BackgroundJobCardProps> = ({
  job,
  nowMs,
  expanded,
  killing,
  onToggleExpand,
  onKill,
  onSendStdin,
}) => {
  const [stdinDraft, setStdinDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [stdinError, setStdinError] = useState('');
  const [copied, setCopied] = useState(false);
  const logRef = useRef<HTMLPreElement>(null);
  const stickToBottomRef = useRef(true);

  const secs = Math.max(0, Math.floor((nowMs - job.started_at_ms) / 1000));
  const folder = job.cwd.split('/').filter(Boolean).pop() || job.cwd;
  const status = resolveJobStatus(job, secs);
  const outputText = job.output.trim();

  useEffect(() => {
    if (expanded) {
      stickToBottomRef.current = true;
    }
  }, [expanded]);

  useEffect(() => {
    if (expanded && job.running && stickToBottomRef.current && logRef.current) {
      logRef.current.scrollTop = logRef.current.scrollHeight;
    }
  }, [expanded, job.running, job.output]);

  const submitStdin = async () => {
    if (!stdinDraft || sending) {
      return;
    }
    setSending(true);
    setStdinError('');
    try {
      await onSendStdin(stdinDraft);
      setStdinDraft('');
    } catch (err) {
      setStdinError(err instanceof Error ? err.message : '发送失败，进程可能已结束');
    } finally {
      setSending(false);
    }
  };

  const copyOutput = () => {
    if (!outputText) {
      return;
    }
    void navigator.clipboard.writeText(outputText).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    });
  };

  return (
    <div className={`tn-job-card${expanded ? ' expanded' : ''}${job.running ? ' running' : ''}`}>
      <div
        className="tn-task-row tn-job-head"
        role="button"
        tabIndex={0}
        aria-expanded={expanded}
        onClick={onToggleExpand}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) {
            return;
          }
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onToggleExpand();
          }
        }}
      >
        <div className="tn-task-main">
          <div className="tn-task-top">
            <span className={`tn-tasks-dot${status.dotClass}`} />
            <code className="tn-job-cmd tn-truncate" title={job.command}>
              {job.command}
            </code>
            <span className={`tn-job-badge ${status.tone}`}>{status.label}</span>
          </div>
          <div className="tn-task-meta">
            <span className="tn-task-target" title={job.cwd}>
              {folder}
            </span>
            {job.pid ? <span className="tn-job-mono">PID {job.pid}</span> : null}
            <span className="tn-job-mono tn-job-id">{job.id}</span>
          </div>
        </div>
        <div className="tn-job-actions" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            className={`tn-mini-btn${expanded ? ' active' : ''}`}
            onClick={onToggleExpand}
          >
            {expanded ? '收起' : '日志'}
          </button>
          {job.running && (
            <button
              type="button"
              className="tn-mini-btn tn-mini-btn-danger"
              disabled={killing}
              onClick={onKill}
            >
              {killing ? '停止中…' : '停止'}
            </button>
          )}
        </div>
      </div>

      {expanded && (
        <div className="tn-job-log-wrap">
          <div className="tn-job-log-bar">
            <span>输出日志</span>
            <button
              type="button"
              className="tn-job-copy-btn"
              disabled={!outputText}
              onClick={copyOutput}
            >
              {copied ? '已复制' : '复制'}
            </button>
          </div>
          <pre
            ref={logRef}
            className="tn-runner-out tn-job-log"
            onScroll={(e) => {
              const el = e.currentTarget;
              stickToBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 28;
            }}
          >
            {outputText || '(暂无日志输出)'}
          </pre>
          {job.running && (
            <>
              <div className="tn-job-stdin-row">
                <input
                  className="tn-job-stdin-input"
                  value={stdinDraft}
                  disabled={sending}
                  placeholder="输入内容并回车发送到进程…"
                  onChange={(e) => {
                    setStdinDraft(e.target.value);
                    if (stdinError) {
                      setStdinError('');
                    }
                  }}
                  onKeyDown={(e) => {
                    if (e.nativeEvent.isComposing || e.keyCode === 229) {
                      return;
                    }
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void submitStdin();
                    }
                  }}
                />
                <button
                  type="button"
                  className="tn-mini-btn"
                  disabled={!stdinDraft || sending}
                  onClick={() => void submitStdin()}
                >
                  {sending ? '发送中' : '发送'}
                </button>
              </div>
              {stdinError && <div className="tn-job-stdin-err">{stdinError}</div>}
            </>
          )}
        </div>
      )}
    </div>
  );
};

function resolveJobStatus(
  job: BackgroundJob,
  secs: number
): { label: string; tone: string; dotClass: string } {
  if (job.running) {
    return { label: formatDuration(secs), tone: 'running', dotClass: '' };
  }
  if (job.exit_code === -1) {
    return { label: '已停止', tone: 'muted', dotClass: ' stopped' };
  }
  if ((job.exit_code ?? 0) === 0) {
    return { label: '已完成', tone: 'success', dotClass: ' success' };
  }
  return { label: `exit ${job.exit_code}`, tone: 'danger', dotClass: ' danger' };
}

function formatDuration(secs: number): string {
  if (secs < 60) {
    return `${secs}s`;
  }
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  return `${m}m ${s}s`;
}
