import React, { useState } from 'react';
import { OpenChatTab } from '../types';
import { CheckIcon, CompactIcon, ExportIcon, HistoryIcon, PlusIcon } from './Icons';

interface HeaderProps {
  tabs: OpenChatTab[];
  activeTabId: string;
  historyOpen: boolean;
  canCompact: boolean;
  canExport: boolean;
  onSelectTab: (tabId: string) => void;
  onCloseTab: (tabId: string) => void;
  onCompact: () => void;
  onExport: () => Promise<boolean>;
  onNewSession: () => void;
  onToggleHistory: () => void;
}

const TabStrip: React.FC<{
  tabs: OpenChatTab[];
  activeTabId: string;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
}> = ({ tabs, activeTabId, onSelect, onClose }) => (
  <div className="tnexus-tabs" role="tablist">
    {tabs.map((tab) => (
      <div
        key={tab.id}
        role="tab"
        aria-selected={tab.id === activeTabId}
        className={`tnexus-tab${tab.id === activeTabId ? ' active' : ''}`}
        title={tab.title}
        onClick={() => onSelect(tab.id)}
      >
        <span className="tnexus-tab-label">{tab.title}</span>
        {tabs.length > 1 && (
          <button
            type="button"
            className="tnexus-tab-close"
            title="Close tab"
            onClick={(e) => {
              e.stopPropagation();
              onClose(tab.id);
            }}
          >
            ×
          </button>
        )}
      </div>
    ))}
  </div>
);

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
      <TabStrip
        tabs={p.tabs}
        activeTabId={p.activeTabId}
        onSelect={p.onSelectTab}
        onClose={p.onCloseTab}
      />
      <div className="tnexus-header-actions">
        <button
          type="button"
          className="tnexus-icon-btn"
          onClick={p.onNewSession}
          title="New Chat Tab"
          aria-label="New Chat Tab"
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
