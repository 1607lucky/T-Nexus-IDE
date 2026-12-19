import React from 'react';
import { SavedSessionSummary } from '../types';

interface SessionDrawerProps {
  open: boolean;
  activeSessionId: string;
  sessions: SavedSessionSummary[];
  onSelect: (sessionId: string) => void;
  onDelete: (sessionId: string) => void;
  onClose: () => void;
}

export const SessionDrawer: React.FC<SessionDrawerProps> = ({
  open,
  activeSessionId,
  sessions,
  onSelect,
  onDelete,
  onClose,
}) => {
  if (!open) {
    return null;
  }

  return (
    <div className="tnexus-history-drawer">
      <div className="tnexus-history-head">
        <span>Chat History ({sessions.length})</span>
        <button type="button" className="tnexus-ghost-btn" onClick={onClose}>
          Close
        </button>
      </div>
      {sessions.length === 0 ? (
        <div className="tnexus-history-empty">No saved sessions yet.</div>
      ) : (
        <div className="tnexus-history-list">
          {sessions.map((s) => (
            <div
              key={s.id}
              className={`tnexus-history-item${s.id === activeSessionId ? ' active' : ''}`}
            >
              <button type="button" className="tnexus-history-open" onClick={() => onSelect(s.id)}>
                <span className="tnexus-history-title">{s.title}</span>
                <span className="tnexus-history-meta">
                  {s.mode} · {s.messageCount} msgs
                </span>
              </button>
              <button
                type="button"
                className="tnexus-chip-rm"
                aria-label="Delete session"
                onClick={() => onDelete(s.id)}
              >
                ×
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
