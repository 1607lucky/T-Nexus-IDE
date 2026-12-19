import React, { useState } from 'react';
import { useT } from '../i18n';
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
}> = ({ tabs, activeTabId, onSelect, onClose }) => {
  const t = useT();
  return (
    <div className="tnexus-tabs" role="tablist">
      {tabs.map((tab) => {
        const displayTitle = tab.title === 'New Chat' ? t('newChat') : tab.title;
        return (
          <div
            key={tab.id}
            role="tab"
            aria-selected={tab.id === activeTabId}
            className={`tnexus-tab${tab.id === activeTabId ? ' active' : ''}`}
            title={displayTitle}
            onClick={() => onSelect(tab.id)}
          >
            <span className="tnexus-tab-label">
              {tab.busy && <span className="tnexus-tab-dot" aria-label="Running" />}
              {displayTitle}
            </span>
            {tabs.length > 1 && (
              <button
                type="button"
                className="tnexus-tab-close"
                title={t('closeTab')}
                onClick={(e) => {
                  e.stopPropagation();
                  onClose(tab.id);
                }}
              >
                ×
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
};

export const Header: React.FC<HeaderProps> = (p) => {
  const t = useT();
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
          title={t('newChatTab')}
          aria-label={t('newChatTab')}
        >
          <PlusIcon />
        </button>
        <button
          type="button"
          className={`tnexus-icon-btn${p.historyOpen ? ' active' : ''}`}
          onClick={p.onToggleHistory}
          title={t('pastChats')}
          aria-label={t('pastChats')}
        >
          <HistoryIcon />
        </button>
        {p.canCompact && (
          <button
            type="button"
            className="tnexus-icon-btn"
            onClick={p.onCompact}
            title={t('compact')}
            aria-label={t('compact')}
          >
            <CompactIcon />
          </button>
        )}
        {p.canExport && (
          <button
            type="button"
            className="tnexus-icon-btn"
            onClick={() => void handleExport()}
            title={exported ? t('copiedMd') : t('exportMd')}
            aria-label={t('exportMd')}
          >
            {exported ? <CheckIcon /> : <ExportIcon />}
          </button>
        )}
      </div>
    </header>
  );
};
