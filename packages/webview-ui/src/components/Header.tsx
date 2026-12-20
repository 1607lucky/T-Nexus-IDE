import React, { useState } from 'react';
import { useT } from '../i18n';
import { postToExtension } from '../services/vscode';
import { OpenChatTab } from '../types';
import { HistoryIcon, PlusIcon } from './Icons';
import { MoreMenu } from './ComposerPills';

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
  onMoveTab?: (from: number, to: number) => void;
}

const TabStrip: React.FC<{
  tabs: OpenChatTab[];
  activeTabId: string;
  onSelect: (id: string) => void;
  onClose: (id: string) => void;
  onMove?: (from: number, to: number) => void;
}> = ({ tabs, activeTabId, onSelect, onClose, onMove }) => {
  const t = useT();
  return (
    <div className="tnexus-tabs" role="tablist">
      {tabs.map((tab, idx) => {
        const displayTitle = tab.title === 'New Chat' ? t('newChat') : tab.title;
        return (
          <div
            key={tab.id}
            role="tab"
            aria-selected={tab.id === activeTabId}
            className={`tnexus-tab${tab.id === activeTabId ? ' active' : ''}`}
            title={tab.target ? `${displayTitle} · ${tab.target.path}` : displayTitle}
            draggable
            onDragStart={(e) => e.dataTransfer.setData('text/plain', String(idx))}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const from = Number(e.dataTransfer.getData('text/plain'));
              if (!Number.isNaN(from)) {
                onMove?.(from, idx);
              }
            }}
            onClick={() => onSelect(tab.id)}
          >
            <span className="tnexus-tab-label">
              {tab.busy && <span className="tnexus-tab-dot" aria-label="Running" />}
              {tab.unread && <span className="tnexus-tab-dot" aria-label="Unread" />}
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
        onMove={p.onMoveTab}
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
        <MoreMenu title={t('moreOptions')}>
          {p.canCompact && (
            <button type="button" className="tnexus-settings-item" onClick={p.onCompact}>
              {t('compact')}
            </button>
          )}
          {p.canExport && (
            <button
              type="button"
              className="tnexus-settings-item"
              onClick={() => void handleExport()}
            >
              {exported ? t('copiedMd') : t('exportMd')}
            </button>
          )}
          <button
            type="button"
            className="tnexus-settings-item"
            onClick={() => postToExtension('settings/openTnexus')}
          >
            {t('settings')}
          </button>
        </MoreMenu>
      </div>
    </header>
  );
};
