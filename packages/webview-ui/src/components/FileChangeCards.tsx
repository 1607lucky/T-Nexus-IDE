import React from 'react';
import { useT } from '../i18n';
import { postToHost } from '../services/host';
import { CheckpointBadge } from '../types';
import { ChevronRightIcon } from './Icons';
import { FileTypeIcon } from './FileTypeIcon';

const ACTION_LABEL_KEYS: Record<
  string,
  'fileChangeCreate' | 'fileChangeModify' | 'fileChangeDelete' | 'fileChangeRename'
> = {
  create: 'fileChangeCreate',
  modify: 'fileChangeModify',
  delete: 'fileChangeDelete',
  rename: 'fileChangeRename',
};

export const FileChangeCards: React.FC<{ checkpoints: CheckpointBadge[] }> = ({ checkpoints }) => {
  const t = useT();
  if (checkpoints.length === 0) {
    return null;
  }
  return (
    <div className="tnexus-file-changes">
      {checkpoints.map((cp) => {
        const action = cp.action || 'modify';
        const label = t(ACTION_LABEL_KEYS[action] ?? 'fileChangeModify');
        const { name, dir } = splitPath(cp.filePath || cp.summary);
        const hasStats =
          action !== 'rename' &&
          typeof cp.insertions === 'number' &&
          typeof cp.deletions === 'number';
        return (
          <button
            key={cp.checkpointId}
            type="button"
            className="tnexus-file-change"
            title={cp.filePath ? `${cp.filePath} · ${label}` : cp.summary}
            disabled={!cp.filePath}
            onClick={() => {
              if (!cp.filePath) {
                return;
              }
              postToHost('checkpoint/diff', {
                checkpointId: cp.checkpointId,
                filePath: cp.filePath,
              });
            }}
          >
            {cp.filePath && (
              <span className="tnexus-file-change-chevron" aria-hidden="true">
                <ChevronRightIcon size={14} />
              </span>
            )}
            <span className={`tnexus-file-change-icon action-${action}`} aria-label={label}>
              <FileTypeIcon filePath={cp.filePath} size={15} />
            </span>
            <span className="tnexus-file-change-name">{name}</span>
            {dir && <span className="tnexus-file-change-dir">{dir}</span>}
            {hasStats && (
              <span className="tnexus-file-change-stats">
                <span className="tnexus-file-stat-add">+{cp.insertions}</span>
                <span className="tnexus-file-stat-del">-{cp.deletions}</span>
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
};

export function splitPath(fullPath: string): { name: string; dir: string } {
  const parts = fullPath.split(/[\\/]/).filter(Boolean);
  if (parts.length <= 1) {
    return { name: parts[0] ?? fullPath, dir: '' };
  }
  return { name: parts[parts.length - 1], dir: parts.slice(0, -1).join('/') };
}
