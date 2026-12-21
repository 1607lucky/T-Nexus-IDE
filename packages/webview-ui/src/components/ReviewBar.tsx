import React, { useMemo, useState } from 'react';
import { useT } from '../i18n';
import { postToHost } from '../services/host';
import { CheckpointBadge } from '../types';
import { FileTypeIcon } from './FileTypeIcon';
import { ChevronDownIcon, ChevronRightIcon, UndoIcon } from './Icons';

interface ReviewBarProps {
  items: CheckpointBadge[];
  onUndo: (checkpointId: string) => void;
  onKeepAll: () => void;
  onFindIssues: () => void;
}

interface FileReview {
  filePath: string;
  items: CheckpointBadge[];
}

export const ReviewBar: React.FC<ReviewBarProps> = ({ items, onUndo, onKeepAll, onFindIssues }) => {
  const t = useT();
  const [open, setOpen] = useState(false);
  const files = useMemo(() => groupByFile(items), [items]);
  const stats = useMemo(() => {
    let added = 0;
    let removed = 0;
    let known = false;
    for (const item of items) {
      if (typeof item.insertions === 'number' || typeof item.deletions === 'number') {
        known = true;
      }
      added += item.insertions ?? 0;
      removed += item.deletions ?? 0;
    }
    return { added, removed, known };
  }, [items]);
  if (files.length === 0) {
    return null;
  }

  return (
    <div className={`tnexus-review-bar${open ? '' : ' collapsed'}`}>
      <div className="tnexus-review-head">
        <button
          type="button"
          className="tnexus-review-toggle"
          aria-expanded={open}
          onClick={() => setOpen((prev) => !prev)}
        >
          <span className="tnexus-review-chevron" aria-hidden="true">
            {open ? <ChevronDownIcon size={16} /> : <ChevronRightIcon size={16} />}
          </span>
          <span className="tnexus-review-summary">
            {t('reviewPrefix')} · {files.length}{' '}
            {files.length === 1 ? t('reviewSuffixOne') : t('reviewSuffix')}
          </span>
          {stats.known && (
            <span className="tnexus-review-stats">
              <span className="tnexus-file-stat-add">+{stats.added}</span>
              <span className="tnexus-file-stat-del">-{stats.removed}</span>
            </span>
          )}
        </button>
        {open && (
          <>
            <button type="button" className="tnexus-ghost-btn" onClick={onFindIssues}>
              {t('findIssues')}
            </button>
            <button type="button" className="tnexus-ghost-btn" onClick={onKeepAll}>
              {t('keepAll')}
            </button>
          </>
        )}
      </div>
      {open && (
        <div className="tnexus-review-list">
          {files.map((file) => (
            <ReviewRow key={file.filePath} file={file} onUndo={onUndo} />
          ))}
        </div>
      )}
    </div>
  );
};

const ReviewRow: React.FC<{ file: FileReview; onUndo: (checkpointId: string) => void }> = ({
  file,
  onUndo,
}) => {
  const t = useT();
  const earliest = file.items[0];
  const stats = useMemo(() => {
    let added = 0;
    let removed = 0;
    let known = false;
    for (const item of file.items) {
      if (typeof item.insertions === 'number' || typeof item.deletions === 'number') {
        known = true;
      }
      added += item.insertions ?? 0;
      removed += item.deletions ?? 0;
    }
    return { added, removed, known };
  }, [file.items]);
  return (
    <div className="tnexus-review-row">
      <span className="tnexus-review-file-icon" aria-hidden="true">
        <FileTypeIcon filePath={file.filePath} size={14} />
      </span>
      <button
        type="button"
        className="tnexus-review-file"
        title={`Diff ${file.filePath}`}
        onClick={() => {
          postToHost('checkpoint/diff', {
            checkpointId: earliest.checkpointId,
            filePath: file.filePath,
          });
        }}
      >
        {fileLabel(file.filePath)}
      </button>
      {stats.known && (
        <span className="tnexus-review-stats">
          <span className="tnexus-file-stat-add">+{stats.added}</span>
          <span className="tnexus-file-stat-del">-{stats.removed}</span>
        </span>
      )}
      <button
        type="button"
        className="tnexus-review-undo"
        title={t('undo')}
        aria-label={t('undo')}
        onClick={() => file.items.forEach((item) => onUndo(item.checkpointId))}
      >
        <UndoIcon size={14} />
      </button>
    </div>
  );
};

function fileLabel(filePath: string): string {
  const parts = filePath.split(/[\\/]/);
  return parts[parts.length - 1] || filePath;
}

function groupByFile(items: CheckpointBadge[]): FileReview[] {
  const map = new Map<string, CheckpointBadge[]>();
  for (const item of items) {
    const key = item.filePath || item.summary;
    const list = map.get(key) ?? [];
    list.push(item);
    map.set(key, list);
  }
  return Array.from(map.entries()).map(([filePath, grouped]) => ({ filePath, items: grouped }));
}
