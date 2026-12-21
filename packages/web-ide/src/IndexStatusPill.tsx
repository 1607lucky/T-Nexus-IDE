import React, { useEffect, useRef, useState } from 'react';
import { RefreshIcon } from './Icons';

interface IndexStatusPillProps {
  indexing: boolean;
  indexLabel: string;
  canIndex: boolean;
  onReindex: () => void;
}

export const IndexStatusPill: React.FC<IndexStatusPillProps> = ({
  indexing,
  indexLabel,
  canIndex,
  onReindex,
}) => {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const indexed = Boolean(indexLabel) && !indexLabel.toLowerCase().includes('error');

  useEffect(() => {
    if (!open) {
      return;
    }
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const state = indexing ? 'indexing' : indexed ? 'ready' : 'idle';
  const statusText = indexing ? '索引中' : indexed ? '已索引' : '未索引';

  return (
    <div className="tn-index-pill-wrap" ref={rootRef}>
      <button
        type="button"
        className={`tn-index-pill ${state}`}
        title="代码库索引状态"
        onClick={() => setOpen((prev) => !prev)}
      >
        <span className={`tn-index-dot ${state}`} />
        <span>{statusText}</span>
      </button>
      {open && (
        <div className="tn-index-popover" role="dialog" aria-label="索引详情">
          <div className="tn-index-popover-head">
            <span className={`tn-index-dot ${state}`} />
            <strong>{statusText}</strong>
          </div>
          <p className="tn-index-popover-label">{indexLabel || '尚未为当前项目建立索引'}</p>
          <button
            type="button"
            className="tn-btn-subtle tn-index-popover-btn"
            disabled={indexing || !canIndex}
            onClick={() => {
              onReindex();
              setOpen(false);
            }}
          >
            <RefreshIcon size={13} />
            <span>{indexing ? '索引中…' : '重新建立索引'}</span>
          </button>
          {!canIndex && <p className="tn-index-popover-hint">请先绑定项目或工作空间。</p>}
        </div>
      )}
    </div>
  );
};
