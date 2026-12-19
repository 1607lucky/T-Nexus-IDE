import React from 'react';

interface HeaderProps {
  indexing: boolean;
  indexLabel: string;
  onReindex: () => void;
}

export const Header: React.FC<HeaderProps> = ({ indexing, indexLabel, onReindex }) => (
  <>
    <header className="tnexus-header">
      <span className="tnexus-title">T-Nexus IDE</span>
      <div className="tnexus-header-actions">
        <button
          className="tnexus-ghost-btn"
          disabled={indexing}
          onClick={onReindex}
          title="Rebuild local Tantivy codebase index"
        >
          {indexing ? 'Indexing...' : 'Re-index'}
        </button>
        <span className="tnexus-badge">Rust Core</span>
      </div>
    </header>
    {indexLabel && <div className="tnexus-status-bar">{indexLabel}</div>}
  </>
);
