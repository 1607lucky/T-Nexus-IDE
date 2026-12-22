import React, { useEffect, useRef } from 'react';
import { UiLanguage } from '../i18n';

interface FindBarProps {
  query: string;
  matchCount: number;
  activeIndex: number;
  language: UiLanguage;
  onChange: (next: string) => void;
  onStep: (dir: 1 | -1) => void;
  onClose: () => void;
}

export const FindBar: React.FC<FindBarProps> = ({
  query,
  matchCount,
  activeIndex,
  language,
  onChange,
  onStep,
  onClose,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  const countLabel = !query.trim()
    ? ''
    : matchCount === 0
      ? '0 / 0'
      : `${activeIndex + 1} / ${matchCount}`;

  return (
    <div className="tnexus-find-wrap" role="search">
      <input
        ref={inputRef}
        className="tnexus-history-search tnexus-find-input"
        value={query}
        placeholder={language === 'en' ? 'Find in conversation' : '在对话中查找'}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) {
            return;
          }
          if (e.key === 'Escape') {
            onClose();
          } else if (e.key === 'Enter' && matchCount > 0) {
            e.preventDefault();
            onStep(e.shiftKey ? -1 : 1);
          }
        }}
      />
      {countLabel && <span className="tnexus-find-count">{countLabel}</span>}
      <button
        type="button"
        className="tnexus-find-btn"
        disabled={matchCount === 0}
        onClick={() => onStep(-1)}
        aria-label={language === 'en' ? 'Previous match' : '上一处'}
        title={language === 'en' ? 'Previous (Shift+Enter)' : '上一处 (Shift+Enter)'}
      >
        ↑
      </button>
      <button
        type="button"
        className="tnexus-find-btn"
        disabled={matchCount === 0}
        onClick={() => onStep(1)}
        aria-label={language === 'en' ? 'Next match' : '下一处'}
        title={language === 'en' ? 'Next (Enter)' : '下一处 (Enter)'}
      >
        ↓
      </button>
      <button
        type="button"
        className="tnexus-find-btn"
        onClick={onClose}
        aria-label={language === 'en' ? 'Close find' : '关闭查找'}
      >
        ×
      </button>
    </div>
  );
};
