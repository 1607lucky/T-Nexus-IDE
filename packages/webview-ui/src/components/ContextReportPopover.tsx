import React, { useEffect, useState } from 'react';
import {
  buildContextWindowChoices,
  formatContextWindowSource,
  getContextWindowMeta,
} from '../services/contextWindowMeta';
import { postToHost } from '../services/host';
import type { ContextReport } from '../types';

interface ContextReportPopoverProps {
  open: boolean;
  conversationTokens: number;
  /** Configured model context window (tokens); falls back to report or 128k. */
  contextWindow?: number | null;
  onClose: () => void;
}

const STATIC_LABELS = [
  'System prompt',
  'Tool definitions',
  'Rules',
  'Skills',
  'MCP & dynamic tools',
  'Subagent definitions',
];

function fmt(n: number): string {
  if (n >= 1000) {
    return `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}k`;
  }
  return String(n);
}

export const ContextReportPopover: React.FC<ContextReportPopoverProps> = ({
  open,
  conversationTokens,
  contextWindow,
  onClose,
}) => {
  const [report, setReport] = useState<ContextReport | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) {
      return;
    }
    setError('');
    postToHost('context/report');
    const onMessage = (event: MessageEvent) => {
      const data = event.data as { type?: string; payload?: ContextReport & { error?: string } };
      if (data?.type !== 'context/reportResult') {
        return;
      }
      if (data.payload?.error) {
        setError(data.payload.error);
        return;
      }
      setReport(data.payload ?? null);
    };
    window.addEventListener('message', onMessage);
    const onDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      if (!target.closest('.tnexus-context-popover') && !target.closest('.tnexus-context-btn')) {
        onClose();
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('message', onMessage);
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);

  if (!open) {
    return null;
  }

  const staticCats = report?.categories ?? STATIC_LABELS.map((label) => ({ label, tokens: 0 }));
  const rows = [
    ...staticCats.filter((c) => c.label !== 'Conversation'),
    { label: 'Conversation', tokens: conversationTokens },
  ];
  const used = rows.reduce((sum, c) => sum + c.tokens, 0);
  const max = Math.max(
    1,
    (contextWindow && contextWindow > 0 ? contextWindow : null) ??
      (report?.max_tokens && report.max_tokens > 0 ? report.max_tokens : null) ??
      128000
  );
  const pct = Math.min(100, Math.round((used / max) * 100));
  const meta = getContextWindowMeta();
  const sourceLabel = formatContextWindowSource(meta.source);
  const choices = buildContextWindowChoices(meta.modelMaxTokens);
  const isManual = meta.source === 'manual';

  return (
    <div className="tnexus-context-popover" role="dialog" aria-label="上下文用量报表">
      <div className="tnexus-context-popover-head">
        <span>上下文用量</span>
        <span className="tnexus-context-popover-usage">
          {fmt(used)} / {fmt(max)}
        </span>
      </div>
      <div className="tnexus-context-bar">
        <div
          className={`tnexus-context-bar-fill${pct >= 65 ? ' warn' : ''}`}
          style={{ width: `${pct}%` }}
        />
      </div>
      <div className="tnexus-context-popover-pct">
        {pct}% 已使用 · {sourceLabel}
      </div>
      {choices.length > 1 && (
        <div className="tnexus-context-tiers" role="radiogroup" aria-label="上下文窗口上限">
          {choices.map((choice) => {
            const active = choice.isMax ? !isManual : isManual && max === choice.tokens;
            return (
              <button
                key={choice.label}
                type="button"
                role="radio"
                aria-checked={active}
                className={`tnexus-context-tier${active ? ' active' : ''}`}
                onClick={() => postToHost('config/setContextWindow', { tokens: choice.value })}
              >
                {choice.label}
              </button>
            );
          })}
        </div>
      )}
      {error && <div className="tnexus-context-popover-err">{error}</div>}
      <ul className="tnexus-context-breakdown">
        {rows.map((cat) => (
          <li key={cat.label} className="tnexus-context-row">
            <span className="tnexus-context-row-label">{cat.label}</span>
            <span className="tnexus-context-row-tokens">{fmt(cat.tokens)}</span>
            <span className="tnexus-context-row-bar" aria-hidden="true">
              <span style={{ width: `${used ? Math.round((cat.tokens / used) * 100) : 0}%` }} />
            </span>
          </li>
        ))}
      </ul>
      <div className="tnexus-context-popover-foot">上下文会在接近上限时自动压缩</div>
    </div>
  );
};
