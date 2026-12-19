import React, { useEffect, useRef, useState } from 'react';
import { postToExtension } from '../services/vscode';

interface HeaderProps {
  indexing: boolean;
  indexLabel: string;
  canCompact: boolean;
  onCompact: () => void;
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

export const Header: React.FC<HeaderProps> = ({
  indexing,
  indexLabel,
  canCompact,
  onCompact,
  onReindex,
  onNewSession,
  onToggleHistory,
}) => (
  <>
    <header className="tnexus-header">
      <span className="tnexus-title">T-Nexus IDE</span>
      <div className="tnexus-header-actions">
        <button type="button" className="tnexus-ghost-btn" onClick={onNewSession} title="New chat">
          + New
        </button>
        {canCompact && (
          <button
            type="button"
            className="tnexus-ghost-btn"
            onClick={onCompact}
            title="Compact older messages to save context window"
          >
            Compact
          </button>
        )}
        <button
          type="button"
          className="tnexus-ghost-btn"
          onClick={onToggleHistory}
          title="Chat history"
        >
          History
        </button>
        <button
          type="button"
          className="tnexus-ghost-btn"
          disabled={indexing}
          onClick={onReindex}
          title="Rebuild local Tantivy codebase index"
        >
          {indexing ? 'Indexing...' : 'Re-index'}
        </button>
        <SettingsMenu />
      </div>
    </header>
    {indexLabel && <div className="tnexus-status-bar">{indexLabel}</div>}
  </>
);
