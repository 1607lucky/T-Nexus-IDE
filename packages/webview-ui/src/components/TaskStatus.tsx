import React, { useEffect, useState } from 'react';
import { formatDuration } from '../formatDuration';
import { useT } from '../i18n';
import { ChatMessage } from '../types';

type TaskPhase =
  'compacting' | 'approval' | 'question' | 'tool' | 'thinking' | 'generating' | 'waiting';

const STALE_AFTER_MS = 30_000;

export const TaskStatus: React.FC<{
  message: ChatMessage;
  onStop?: () => void;
  onStopAndRetry?: () => void;
}> = ({ message, onStop, onStopAndRetry }) => {
  const t = useT();
  const streaming = Boolean(message.streaming);
  const now = useTick(streaming);
  const startedAt = message.startedAt ?? message.reasoningStartedAt ?? message.lastActivityAt;

  if (!streaming) {
    const durationMs = finalDuration(message);
    const text = formatDuration(durationMs);
    const interrupted = Boolean(message.error);
    if (!text && !interrupted) {
      return null;
    }
    const breakdown = breakdownTitle(message, t);
    return (
      <div className={`tnexus-task-status ${interrupted ? 'interrupted' : 'done'}`}>
        <span className="tnexus-task-meta" title={breakdown}>
          {interrupted ? t('taskInterrupted') : t('taskTotal')}
          {interrupted && text ? ` · ${t('taskTotal')} ${text}` : text ? ` ${text}` : ''}
        </span>
      </div>
    );
  }

  const phase = resolvePhase(message);
  const phaseLabel = t(PHASE_KEYS[phase]);
  const elapsed = formatDuration(startedAt ? Math.max(0, now - startedAt) : undefined);
  const idleMs = message.lastActivityAt ? Math.max(0, now - message.lastActivityAt) : 0;
  const stale = phase !== 'approval' && phase !== 'question' && idleMs >= STALE_AFTER_MS;
  const idleText = formatDuration(idleMs) || `${Math.round(idleMs / 1000)}s`;
  return (
    <div className="tnexus-live-wait tnexus-task-status live" role="status" aria-live="polite">
      <span className="tnexus-wave-dots" aria-hidden="true">
        <i />
        <i />
        <i />
      </span>
      <span className="tnexus-thinking-shimmer">{phaseLabel}</span>
      {elapsed && <span className="tnexus-wait-secs">{elapsed}</span>}
      {stale && (
        <span className="tnexus-task-stalled">
          {t('taskStalled').replace('{d}', idleText)}
          {onStop && (
            <button type="button" className="tnexus-inline-action" onClick={onStop}>
              {t('stopTitle')}
            </button>
          )}
          {onStopAndRetry && (
            <button type="button" className="tnexus-inline-action" onClick={onStopAndRetry}>
              {t('stopAndRetry')}
            </button>
          )}
        </span>
      )}
    </div>
  );
};

function useTick(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) {
      setNow(Date.now());
      return;
    }
    const id = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [active]);
  return now;
}

const PHASE_KEYS: Record<
  TaskPhase,
  | 'taskWaiting'
  | 'taskCompacting'
  | 'taskThinking'
  | 'taskGenerating'
  | 'taskTool'
  | 'taskApproval'
  | 'taskQuestion'
> = {
  compacting: 'taskCompacting',
  approval: 'taskApproval',
  question: 'taskQuestion',
  tool: 'taskTool',
  thinking: 'taskThinking',
  generating: 'taskGenerating',
  waiting: 'taskWaiting',
};

function resolvePhase(message: ChatMessage): TaskPhase {
  if (message.phase === 'compacting') {
    return 'compacting';
  }
  if ((message.approvals || []).some((a) => !a.decision)) {
    return 'approval';
  }
  if ((message.questions || []).some((q) => !q.answer)) {
    return 'question';
  }
  if ((message.tools || []).some((tool) => tool.success === undefined)) {
    return 'tool';
  }
  const blocks = message.blocks || [];
  const last = blocks[blocks.length - 1];
  if (
    (last?.kind === 'thinking' && !last.endedAt) ||
    (message.reasoning && !message.reasoningEndedAt)
  ) {
    return 'thinking';
  }
  if (last?.kind === 'text' || (blocks.length === 0 && Boolean(message.content))) {
    return 'generating';
  }
  return 'waiting';
}

function finalDuration(message: ChatMessage): number | undefined {
  if (message.durationMs !== undefined) {
    return message.durationMs;
  }
  const startedAt = message.startedAt ?? message.reasoningStartedAt;
  if (startedAt && message.finishedAt) {
    return Math.max(0, message.finishedAt - startedAt);
  }
  return undefined;
}

function breakdownTitle(message: ChatMessage, t: ReturnType<typeof useT>): string {
  const thinkingMs = (message.blocks || [])
    .filter((b) => b.kind === 'thinking' && b.endedAt)
    .reduce(
      (sum, b) => sum + (b.kind === 'thinking' ? Math.max(0, (b.endedAt ?? 0) - b.startedAt) : 0),
      0
    );
  const toolMs = (message.tools || [])
    .filter((tool) => tool.startedAt && tool.endedAt)
    .reduce((sum, tool) => sum + Math.max(0, (tool.endedAt ?? 0) - (tool.startedAt ?? 0)), 0);
  const parts: string[] = [];
  const think = formatDuration(thinkingMs);
  const tools = formatDuration(toolMs);
  if (think && thinkingMs > 0) {
    parts.push(t('taskThinkPart').replace('{d}', think));
  }
  if (tools && toolMs > 0) {
    parts.push(t('taskToolPart').replace('{d}', tools));
  }
  return parts.join(' · ');
}
