import React, { useEffect, useRef, useState } from 'react';
import { useT } from '../i18n';
import { SavedSessionSummary } from '../types';
import { TrashIcon } from './Icons';

interface SessionDrawerProps {
  open: boolean;
  activeSessionId: string;
  sessions: SavedSessionSummary[];
  onSelect: (sessionId: string) => void;
  onDelete: (sessionId: string) => void;
  onRename: (sessionId: string, title: string) => void;
  onPin: (sessionId: string) => void;
  onClose: () => void;
}

function formatRelativeTime(timestamp: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 60) {
    return 'now';
  }
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) {
    return `${mins}m`;
  }
  const hours = Math.floor(mins / 60);
  if (hours < 24) {
    return `${hours}h`;
  }
  return `${Math.floor(hours / 24)}d`;
}

function usePopoverDismiss(
  open: boolean,
  ref: React.RefObject<HTMLDivElement>,
  onClose: () => void,
  onReset: () => void
): void {
  useEffect(() => {
    if (!open) {
      onReset();
      return;
    }
    const onMouseDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    document.addEventListener('mousedown', onMouseDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onMouseDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open, ref, onClose, onReset]);
}

export const SessionDrawer: React.FC<SessionDrawerProps> = ({
  open,
  activeSessionId,
  sessions,
  onSelect,
  onDelete,
  onRename,
  onPin,
  onClose,
}) => {
  const t = useT();
  const [query, setQuery] = useState('');
  const popRef = useRef<HTMLDivElement>(null);
  usePopoverDismiss(open, popRef, onClose, () => setQuery(''));

  if (!open) {
    return null;
  }

  const needle = query.trim().toLowerCase();
  const filtered = needle
    ? sessions.filter(
        (s) =>
          s.title.toLowerCase().includes(needle) ||
          s.mode.includes(needle) ||
          (s.preview ?? '').toLowerCase().includes(needle)
      )
    : [...sessions].sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)));

  return (
    <div className="tnexus-history-popover" ref={popRef} role="dialog" aria-label="Past Chats">
      <div className="tnexus-history-search-wrap">
        <input
          type="text"
          className="tnexus-history-search"
          placeholder={t('searchChats')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          autoFocus
        />
      </div>
      {filtered.length === 0 ? (
        <div className="tnexus-history-empty">
          {sessions.length === 0 ? t('noPastChats') : t('noMatchingChats')}
        </div>
      ) : (
        <div className="tnexus-history-list">
          {filtered.map((s) => (
            <div
              key={s.id}
              className={`tnexus-history-item${s.id === activeSessionId ? ' active' : ''}`}
            >
              <button
                type="button"
                className="tnexus-history-open"
                onClick={() => {
                  onSelect(s.id);
                  onClose();
                }}
              >
                <span className="tnexus-history-title">{s.title}</span>
                <span className="tnexus-history-meta">
                  {s.target ? `${s.target.name} · ` : ''}
                  {s.mode} · {formatRelativeTime(s.updatedAt)}
                </span>
              </button>
              <button
                type="button"
                className="tnexus-icon-btn tnexus-icon-sm"
                onClick={() => onPin(s.id)}
                title="Pin"
              >
                {s.pinned ? '★' : '☆'}
              </button>
              <button
                type="button"
                className="tnexus-icon-btn tnexus-icon-sm"
                onClick={() => {
                  const next = window.prompt('Rename', s.title);
                  if (next?.trim()) {
                    onRename(s.id, next.trim());
                  }
                }}
                title="Rename"
              >
                ✎
              </button>
              <button
                type="button"
                className="tnexus-history-del"
                title={t('deleteChat')}
                aria-label={t('deleteChat')}
                onClick={() => onDelete(s.id)}
              >
                <TrashIcon size={12} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
