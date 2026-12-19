import React, { useEffect, useRef, useState } from 'react';
import { postToExtension } from '../services/vscode';

interface HeaderProps {
  indexing: boolean;
  indexLabel: string;
  canCompact: boolean;
  canExport: boolean;
  onCompact: () => void;
  onExport: () => Promise<boolean>;
  onReindex: () => void;
  onNewSession: () => void;
  onToggleHistory: () => void;
}

const SettingsMenu: React.FC = () => {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) {
      return;
    }
    const onDocClick = (event: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [menuOpen]);

  const openSettings = (target: 'settings/openTnexus' | 'settings/openVscode') => {
    setMenuOpen(false);
    postToExtension(target);
  };

  return (
    <div className="tnexus-settings-wrap" ref={menuRef}>
      <button
        type="button"
        className="tnexus-icon-btn"
        title="Settings (T-Nexus / VS Code)"
        aria-label="Settings"
        onClick={() => setMenuOpen((prev) => !prev)}
      >
        ⚙
      </button>
      {menuOpen && (
        <div className="tnexus-settings-menu" role="menu">
          <button
            type="button"
            className="tnexus-settings-item"
            role="menuitem"
            onClick={() => openSettings('settings/openTnexus')}
          >
            T-Nexus Settings
          </button>
          <button
            type="button"
            className="tnexus-settings-item"
            role="menuitem"
            onClick={() => openSettings('settings/openVscode')}
          >
            VS Code Settings
          </button>
        </div>
      )}
    </div>
  );
};

export const Header: React.FC<HeaderProps> = (p) => {
  const [exported, setExported] = useState(false);
  const handleExport = async () => {
    if (await p.onExport()) {
      setExported(true);
      setTimeout(() => setExported(false), 1500);
    }
  };
  return (
    <>
      <header className="tnexus-header">
        <span className="tnexus-title">T-Nexus IDE</span>
        <div className="tnexus-header-actions">
          <button
            type="button"
            className="tnexus-ghost-btn"
            onClick={p.onNewSession}
            title="New chat"
          >
            + New
          </button>
          {p.canCompact && (
            <button
              type="button"
              className="tnexus-ghost-btn"
              onClick={p.onCompact}
              title="Compact older messages to save context window"
            >
              Compact
            </button>
          )}
          {p.canExport && (
            <button
              type="button"
              className="tnexus-ghost-btn"
              onClick={() => void handleExport()}
              title="Copy conversation as Markdown"
            >
              {exported ? 'Copied!' : 'Export'}
            </button>
          )}
          <button
            type="button"
            className="tnexus-ghost-btn"
            onClick={p.onToggleHistory}
            title="Chat history"
          >
            History
          </button>
          <button
            type="button"
            className="tnexus-ghost-btn"
            disabled={p.indexing}
            onClick={p.onReindex}
            title="Rebuild local Tantivy codebase index"
          >
            {p.indexing ? 'Indexing...' : 'Re-index'}
          </button>
          <SettingsMenu />
        </div>
      </header>
      {p.indexLabel && <div className="tnexus-status-bar">{p.indexLabel}</div>}
    </>
  );
};
