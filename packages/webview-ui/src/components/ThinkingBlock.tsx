import React, { useEffect, useRef, useState } from 'react';
import { useLang } from '../i18n';
import { MarkdownBody } from './MarkdownBody';

export const ThinkingBlock: React.FC<{
  reasoning: string;
  streaming?: boolean;
  live?: boolean;
  startedAt?: number;
  endedAt?: number;
}> = ({ reasoning, streaming, live, startedAt, endedAt }) => {
  const lang = useLang();
  const active = Boolean(live ?? (streaming && reasoning && !endedAt));
  const [open, setOpen] = useState(Boolean(live ?? (streaming && reasoning && !endedAt)));
  const [held, setHeld] = useState(false);
  const [expandedLive, setExpandedLive] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const bodyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (active) {
      setHeld(false);
      setOpen(true);
      return;
    }
    setExpandedLive(false);
    if (!held) {
      setOpen(false);
    }
  }, [active, held]);

  useEffect(() => {
    if (active && open && !expandedLive && bodyRef.current) {
      bodyRef.current.scrollTop = bodyRef.current.scrollHeight;
    }
  }, [active, open, expandedLive, reasoning]);

  useEffect(() => {
    if (!active) {
      return;
    }
    const id = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [active]);

  const elapsedMs = Math.max(0, (endedAt ?? now) - (startedAt ?? now));
  const duration = formatThinkDuration(elapsedMs);
  const title = thoughtTitle(active, duration, lang === 'en');

  return (
    <div className={`tnexus-thinking${active ? ' live' : ''}${open ? ' open' : ''}`}>
      <button
        type="button"
        className="tnexus-thinking-toggle"
        onClick={() => {
          setHeld(true);
          if (active && open && !expandedLive) {
            setExpandedLive(true);
          } else {
            setOpen((prev) => !prev);
          }
        }}
        aria-expanded={open}
      >
        <span className="tnexus-think-chevron" aria-hidden="true">
          {open ? '▾' : '▸'}
        </span>
        <span className={active ? 'tnexus-thinking-shimmer' : undefined}>{title}</span>
      </button>
      {open && reasoning && (
        <div
          ref={bodyRef}
          className={`tnexus-thinking-body${active && !expandedLive ? ' live-compact' : ''}`}
        >
          <MarkdownBody content={reasoning} />
        </div>
      )}
    </div>
  );
};

function thoughtTitle(active: boolean, duration: string | undefined, english: boolean): string {
  if (active) {
    const base = english ? 'Thinking' : '思考中';
    return duration ? `${base} ${duration}` : base;
  }
  if (!duration) {
    return english ? 'Thought' : '思考';
  }
  return english ? `Thought ${duration}` : `思考 ${duration}`;
}

function formatThinkDuration(ms: number): string | undefined {
  if (ms < 1000) {
    return undefined;
  }
  const seconds = Math.max(1, Math.round(ms / 1000));
  if (seconds < 60) {
    return `${seconds}s`;
  }
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return rest > 0 ? `${minutes}m ${rest}s` : `${minutes}m`;
}
