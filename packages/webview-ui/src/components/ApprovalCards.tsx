import React, { useEffect, useState } from 'react';
import { useT } from '../i18n';
import { postToHost } from '../services/host';
import { PendingApproval } from '../types';
import {
  approvalKind,
  cardTitle,
  displayCommand,
  fallbackSummary,
  kindBadge,
  MANAGED_RETRY_REASON,
} from './approvalHelpers';
import { parseCommandOutput } from './ToolCards';

type ApproveHandler = (
  approvalId: string,
  approved: boolean,
  reason?: string,
  managedRetry?: boolean
) => void;

export const ApprovalCards: React.FC<{
  approvals: PendingApproval[];
  onApprove: ApproveHandler;
}> = ({ approvals, onApprove }) => {
  const decided = approvals.filter((apr) => Boolean(apr.decision));
  if (decided.length === 0) {
    return null;
  }
  return (
    <div className="tnexus-approvals">
      {decided.map((apr) => (
        <ReviewCard key={apr.approvalId} approval={apr} onApprove={onApprove} />
      ))}
    </div>
  );
};

export const ApprovalDock: React.FC<{
  approvals: PendingApproval[];
  onApprove: ApproveHandler;
}> = ({ approvals, onApprove }) => {
  const t = useT();
  const current = approvals[0];
  const [rejectOpen, setRejectOpen] = useState(false);
  const [reason, setReason] = useState('');

  useEffect(() => {
    setRejectOpen(false);
    setReason('');
  }, [current?.approvalId]);

  useEffect(() => {
    if (!current) {
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.metaKey || e.ctrlKey || e.altKey) {
        return;
      }
      const el = e.target as HTMLElement | null;
      const tag = el?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el?.isContentEditable) {
        return;
      }
      if (e.key === 'Enter' || e.key.toLowerCase() === 'y') {
        e.preventDefault();
        if (current.suggestManaged) {
          onApprove(current.approvalId, false, MANAGED_RETRY_REASON, true);
        } else {
          onApprove(current.approvalId, true);
        }
      } else if (e.key.toLowerCase() === 'a' && !current.suggestManaged) {
        e.preventDefault();
        postToHost('config/allowCommand', { command: current.command });
        onApprove(current.approvalId, true);
      } else if (e.key === 'Escape' || e.key.toLowerCase() === 'n') {
        e.preventDefault();
        onApprove(current.approvalId, false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [current, onApprove]);

  if (!current) {
    return null;
  }

  const kind = approvalKind(current.command);
  const summaryText = current.summary || fallbackSummary(kind, current.command);
  const isUnbound = Boolean(
    current.cwd && /(?:^|[\\/])\.t-nexus[\\/]unbound$/.test(current.cwd.trim())
  );
  const displayCwd = current.cwd && !isUnbound ? current.cwd : null;

  return (
    <div
      className={`tnexus-approval-dock${current.dangerous ? ' dangerous' : current.suggestManaged ? ' managed' : ''}`}
      role="region"
      aria-label="待审核操作"
    >
      <div className="tnexus-dock-head">
        <div className="tnexus-dock-headline">
          <span className="tnexus-dock-dot" />
          <span className="tnexus-dock-purpose">{summaryText}</span>
        </div>
        <div className="tnexus-dock-badges">
          <span className="tnexus-dock-badge">{kindBadge(kind)}</span>
          {isUnbound && <span className="tnexus-dock-badge warn">未绑定项目</span>}
          {current.dangerous && (
            <span className="tnexus-dock-risk">{current.riskReason || t('highRiskCmd')}</span>
          )}
          {current.suggestManaged && <span className="tnexus-dock-badge warn">建议托管</span>}
          {approvals.length > 1 && (
            <span className="tnexus-dock-count">1 / {approvals.length}</span>
          )}
        </div>
      </div>

      <div className="tnexus-dock-body">
        {displayCwd && <div className="tnexus-dock-meta">{displayCwd}</div>}

        <pre className="tnexus-dock-cmd">
          <span className="tnexus-cmd-prompt">{kind === 'command' ? '$' : '›'}</span>{' '}
          {displayCommand(current.command)}
        </pre>

        {current.preview &&
          (current.suggestManaged ? (
            <ManagedNotice text={current.preview} />
          ) : (
            <DiffPreview text={current.preview} />
          ))}
      </div>

      {rejectOpen ? (
        <div className="tnexus-dock-reason-row">
          <input
            autoFocus
            value={reason}
            placeholder="输入拒绝原因或替代方案（回车确认）"
            onChange={(e) => setReason(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) {
                return;
              }
              if (e.key === 'Enter') {
                e.preventDefault();
                onApprove(current.approvalId, false, reason.trim() || undefined);
              } else if (e.key === 'Escape') {
                setRejectOpen(false);
              }
            }}
          />
          <button
            type="button"
            className="tnexus-dock-btn danger"
            onClick={() => onApprove(current.approvalId, false, reason.trim() || undefined)}
          >
            确认拒绝
          </button>
          <button type="button" className="tnexus-dock-btn" onClick={() => setRejectOpen(false)}>
            返回
          </button>
        </div>
      ) : current.suggestManaged ? (
        <div className="tnexus-dock-actions">
          <div className="tnexus-dock-actions-group">
            <button
              type="button"
              className="tnexus-dock-btn primary"
              title="回车快速确认：让 Agent 改用托管进程执行"
              onClick={() => onApprove(current.approvalId, false, MANAGED_RETRY_REASON, true)}
            >
              <span>改用托管执行</span>
              <kbd className="tnexus-dock-kbd">↵</kbd>
            </button>
            <button
              type="button"
              className="tnexus-dock-btn"
              title="按原命令执行（不会纳入顶部任务面板）"
              onClick={() => onApprove(current.approvalId, true)}
            >
              仍要脱离执行
            </button>
          </div>
          <div className="tnexus-dock-actions-group">
            <button
              type="button"
              className="tnexus-dock-btn ghost"
              onClick={() => setRejectOpen(true)}
            >
              附带原因
            </button>
            <button
              type="button"
              className="tnexus-dock-btn danger"
              onClick={() => onApprove(current.approvalId, false)}
            >
              {t('reject')}
            </button>
          </div>
        </div>
      ) : (
        <div className="tnexus-dock-actions">
          <div className="tnexus-dock-actions-group">
            <button
              type="button"
              className="tnexus-dock-btn primary"
              onClick={() => onApprove(current.approvalId, true)}
            >
              {kind === 'command' ? '允许运行' : '允许'}
            </button>
            <button
              type="button"
              className="tnexus-dock-btn"
              onClick={() => {
                postToHost('config/allowCommand', { command: current.command });
                onApprove(current.approvalId, true);
              }}
            >
              {t('allowAlways')}
            </button>
          </div>
          <div className="tnexus-dock-actions-group">
            <button
              type="button"
              className="tnexus-dock-btn ghost"
              onClick={() => setRejectOpen(true)}
            >
              附带原因
            </button>
            <button
              type="button"
              className="tnexus-dock-btn danger"
              onClick={() => onApprove(current.approvalId, false)}
            >
              {t('reject')}
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

const ManagedNotice: React.FC<{ text: string }> = ({ text }) => (
  <div className="tnexus-dock-notice">
    <div className="tnexus-dock-notice-title">{text.split('\n')[0]?.trim() || text.trim()}</div>
    <div className="tnexus-dock-notice-desc">
      改用托管执行后可在顶部任务面板查看实时日志并一键停止；脱离执行则无法从页面管理。
    </div>
  </div>
);

const DiffPreview: React.FC<{ text: string }> = ({ text }) => (
  <pre className="tnexus-dock-preview">
    {text.split('\n').map((line, i) => {
      const cls = line.startsWith('+ ')
        ? 'diff-add'
        : line.startsWith('- ')
          ? 'diff-del'
          : 'diff-ctx';
      return (
        <div key={i} className={cls}>
          {line}
        </div>
      );
    })}
  </pre>
);

const ReviewCard: React.FC<{
  approval: PendingApproval;
  onApprove: ApproveHandler;
}> = ({ approval, onApprove }) => {
  const t = useT();
  const kind = approvalKind(approval.command);
  const decided = Boolean(approval.decision);
  const ran = approval.decision === 'approved';
  const parsed = parseCommandOutput(approval.output);
  const [outOpen, setOutOpen] = useState(parsed.exitCode !== null && parsed.exitCode !== 0);
  const [copied, setCopied] = useState(false);
  const lineCount = parsed.body ? parsed.body.split('\n').length : 0;
  return (
    <div
      className={`tnexus-cmd-card${approval.dangerous ? ' dangerous' : ''}${decided ? ' decided' : ''}`}
    >
      <div className="tnexus-cmd-head">
        <span className="tnexus-cmd-kicker">
          <span className={`tnexus-tool-status status-${ran ? 'done' : 'failed'}`}>
            {ran ? '✓' : '✕'}
          </span>{' '}
          {cardTitle(kind, decided, ran, t)}
        </span>
        {parsed.exitCode !== null && parsed.exitCode !== 0 && (
          <span className="tnexus-exit-badge failed">exit {parsed.exitCode}</span>
        )}
        {approval.dangerous && !decided && (
          <span className="tnexus-cmd-risk">{t('highRiskCmd')}</span>
        )}
        <button
          type="button"
          className="tnexus-code-btn"
          onClick={() => {
            void navigator.clipboard.writeText(displayCommand(approval.command));
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1400);
          }}
        >
          {copied ? '✓' : t('copy')}
        </button>
      </div>
      {approval.summary && <div className="tnexus-cmd-summary">{approval.summary}</div>}
      <pre className="tnexus-cmd-pre">
        <span className="tnexus-cmd-prompt">{kind === 'command' ? '$' : '›'}</span>{' '}
        {displayCommand(approval.command)}
      </pre>
      {parsed.body && (
        <div className="tnexus-cmd-out-wrap">
          <button
            type="button"
            className="tnexus-cmd-out-toggle"
            aria-expanded={outOpen}
            onClick={() => setOutOpen((v) => !v)}
          >
            <span>{outOpen ? '▾' : '▸'}</span>
            <span>{outOpen ? `隐藏输出 (${lineCount} 行)` : `查看输出 (${lineCount} 行)`}</span>
          </button>
          {outOpen && <pre className="tnexus-cmd-out">{parsed.body}</pre>}
        </div>
      )}
      {!decided && (
        <div className="tnexus-cmd-actions">
          <button
            type="button"
            className="tnexus-cmd-run"
            onClick={() => onApprove(approval.approvalId, true)}
          >
            {kind === 'command' ? t('run') : t('approve')}
          </button>
          <button
            type="button"
            className="tnexus-cmd-skip"
            onClick={() => onApprove(approval.approvalId, false)}
          >
            {t('reject')}
          </button>
        </div>
      )}
    </div>
  );
};
