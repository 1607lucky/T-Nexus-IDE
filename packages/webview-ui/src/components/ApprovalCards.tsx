import React, { useEffect, useState } from 'react';
import { useT } from '../i18n';
import { postToHost } from '../services/host';
import { PendingApproval } from '../types';
import { parseCommandOutput } from './ToolCards';

type ApproveHandler = (
  approvalId: string,
  approved: boolean,
  reason?: string,
  managedRetry?: boolean
) => void;

const MANAGED_RETRY_REASON =
  '用户要求改用托管方式执行：请调用 run_background（或移除 &、nohup、setsid、disown、subprocess.Popen、start_new_session，改为可托管的前台常驻命令）重新发起，不要重复原脱离命令。';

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
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') {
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
      className={`tnexus-approval-dock${current.dangerous ? ' dangerous' : ''}`}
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
          {current.suggestManaged && <span className="tnexus-dock-risk">无法纳入任务面板</span>}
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

        {current.preview && <DiffPreview text={current.preview} />}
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
          <button
            type="button"
            className="tnexus-dock-btn primary"
            onClick={() => onApprove(current.approvalId, false, MANAGED_RETRY_REASON, true)}
          >
            改用托管执行
          </button>
          <button
            type="button"
            className="tnexus-dock-btn"
            onClick={() => onApprove(current.approvalId, true)}
          >
            仍要脱离执行
          </button>
          <button
            type="button"
            className="tnexus-dock-btn danger"
            onClick={() => onApprove(current.approvalId, false)}
          >
            {t('reject')}
          </button>
          <button type="button" className="tnexus-dock-btn" onClick={() => setRejectOpen(true)}>
            附带原因拒绝
          </button>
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

function approvalKind(command: string): 'command' | 'write' | 'mcp' {
  if (command.startsWith('write:')) {
    return 'write';
  }
  if (command.startsWith('mcp:')) {
    return 'mcp';
  }
  return 'command';
}

function kindBadge(kind: 'command' | 'write' | 'mcp'): string {
  if (kind === 'write') {
    return '文件修改';
  }
  if (kind === 'mcp') {
    return 'MCP 工具';
  }
  return '终端命令';
}

function displayCommand(command: string): string {
  if (command.startsWith('write:')) {
    const parts = command.split(':');
    return `${parts[1] || 'write'} ${parts.slice(2).join(':')}`;
  }
  if (command.startsWith('mcp:')) {
    const raw = command.slice(4);
    const match = /^mcp__([^_]+(?:_[^_]+)*)__(.+)$/.exec(raw);
    return match ? `${match[1]} / ${match[2]}` : raw;
  }
  return command;
}

function fallbackSummary(kind: 'command' | 'write' | 'mcp', command: string): string {
  if (kind === 'write') {
    return `修改本地文件：${displayCommand(command)}`;
  }
  if (kind === 'mcp') {
    return `调用外部 MCP 工具：${displayCommand(command)}`;
  }
  return '在终端中执行以下 Shell 命令';
}

function cardTitle(
  kind: 'command' | 'write' | 'mcp',
  decided: boolean,
  ran: boolean,
  t: (key: 'cmdReview' | 'cmdRan' | 'cmdSkipped' | 'writeReview' | 'mcpReview') => string
): string {
  if (kind === 'write') {
    return decided ? (ran ? '已允许修改' : '已拒绝修改') : t('writeReview');
  }
  if (kind === 'mcp') {
    return decided ? (ran ? '已运行 MCP' : '已拒绝 MCP') : t('mcpReview');
  }
  return decided ? (ran ? t('cmdRan') : t('cmdSkipped')) : t('cmdReview');
}
