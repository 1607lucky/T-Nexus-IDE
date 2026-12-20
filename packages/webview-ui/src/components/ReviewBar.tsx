import React, { useMemo } from 'react';
import { useT } from '../i18n';
import { postToExtension } from '../services/vscode';
import { CheckpointBadge } from '../types';

interface ReviewBarProps {
  items: CheckpointBadge[];
  onUndo: (checkpointId: string) => void;
  onKeep: (checkpointId: string) => void;
  onKeepAll: () => void;
  onFindIssues: () => void;
}

interface FileReview {
  filePath: string;
  items: CheckpointBadge[];
}

export const ReviewBar: React.FC<ReviewBarProps> = ({
  items,
  onUndo,
  onKeep,
  onKeepAll,
  onFindIssues,
}) => {
  const t = useT();
  const files = useMemo(() => groupByFile(items), [items]);
  if (files.length === 0) {
    return null;
  }

  return (
    <div className="tnexus-review-bar">
      <div className="tnexus-review-head">
        <span>
          {t('reviewPrefix')} · {files.length}{' '}
          {files.length === 1 ? t('reviewSuffixOne') : t('reviewSuffix')}
        </span>
        <button type="button" className="tnexus-ghost-btn" onClick={onFindIssues}>
          {t('findIssues')}
        </button>
        <button type="button" className="tnexus-ghost-btn" onClick={onKeepAll}>
          {t('keepAll')}
        </button>
      </div>
      <div className="tnexus-review-list">
        {files.map((file) => {
          const earliest = file.items[0];
          return (
            <div key={file.filePath} className="tnexus-review-row">
              <button
                type="button"
                className="tnexus-review-file"
                title={`Diff ${file.filePath}`}
                onClick={() => {
                  postToExtension('checkpoint/diff', {
                    checkpointId: earliest.checkpointId,
                    filePath: file.filePath,
                  });
                }}
              >
                {fileLabel(file.filePath)}
              </button>
              <button
                type="button"
                className="tnexus-ghost-btn"
                onClick={() => file.items.forEach((item) => onUndo(item.checkpointId))}
              >
                {t('undo')}
              </button>
              <button
                type="button"
                className="tnexus-ghost-btn"
                onClick={() => file.items.forEach((item) => onKeep(item.checkpointId))}
              >
                {t('keep')}
              </button>
            </div>
          );
        })}
      </div>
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
