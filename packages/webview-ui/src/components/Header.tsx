import React, { useState } from 'react';
import { CheckIcon, CompactIcon, ExportIcon, HistoryIcon, PlusIcon } from './Icons';

interface HeaderProps {
  title: string;
  historyOpen: boolean;
  canCompact: boolean;
  canExport: boolean;
  onCompact: () => void;
  onExport: () => Promise<boolean>;
  onNewSession: () => void;
  onToggleHistory: () => void;
}

export const Header: React.FC<HeaderProps> = (p) => {
  const [exported, setExported] = useState(false);

  const handleExport = async () => {
    if (await p.onExport()) {
      setExported(true);
      setTimeout(() => setExported(false), 1500);
    }
  };

  return (
    <header className="tnexus-header">
      <span className="tnexus-title" title={p.title}>
        {p.title}
      </span>
      <div className="tnexus-header-actions">
        <button
          type="button"
          className="tnexus-icon-btn"
          onClick={p.onNewSession}
          title="New Chat"
          aria-label="New Chat"
        >
          <PlusIcon />
        </button>
        <button
          type="button"
          className={`tnexus-icon-btn${p.historyOpen ? ' active' : ''}`}
          onClick={p.onToggleHistory}
          title="Past Chats"
          aria-label="Past Chats"
        >
          <HistoryIcon />
        </button>
        {p.canCompact && (
          <button
            type="button"
            className="tnexus-icon-btn"
            onClick={p.onCompact}
            title="Compact Conversation Context"
            aria-label="Compact Conversation"
          >
            <CompactIcon />
          </button>
        )}
        {p.canExport && (
          <button
            type="button"
            className="tnexus-icon-btn"
            onClick={() => void handleExport()}
            title={exported ? 'Copied Markdown!' : 'Export Conversation as Markdown'}
            aria-label="Export Markdown"
          >
            {exported ? <CheckIcon /> : <ExportIcon />}
          </button>
        )}
      </div>
    </header>
  );
};
