import React, { useEffect, useState } from 'react';
import { browse, DirEntry } from './api';

export type PickerMode = 'file' | 'workspace' | 'create';

interface PickerProps {
  title: string;
  mode: PickerMode;
  confirmLabel: string;
  onCancel: () => void;
  onPick: (path: string) => void;
}

export const Picker: React.FC<PickerProps> = ({ title, mode, confirmLabel, onCancel, onPick }) => {
  const [path, setPath] = useState('');
  const [entries, setEntries] = useState<DirEntry[]>([]);
  const [error, setError] = useState('');

  const load = (next: string) => {
    void browse(next)
      .then((result) => {
        setEntries(result.entries);
        setPath(result.path);
        setError('');
      })
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : String(err));
      });
  };

  useEffect(() => {
    load('');
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onCancel();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);

  return (
    <div className="web-modal">
      <div className="web-modal-card">
        <h2>{title}</h2>
        <div className="web-picker-path">{path || 'Home'}</div>
        {error && <div className="web-error">{error}</div>}
        <div className="web-picker-list">
          {path && path !== '/' && (
            <button type="button" onClick={() => load(parentPath(path))}>
              ..
            </button>
          )}
          {entries.map((entry) => (
            <button
              key={entry.path}
              type="button"
              onClick={() => {
                if (entry.is_dir) {
                  load(entry.path);
                  return;
                }
                if (mode === 'file' || (mode === 'workspace' && isWorkspaceFile(entry.name))) {
                  onPick(entry.path);
                }
              }}
            >
              {entry.is_dir ? `${entry.name}/` : entry.name}
            </button>
          ))}
        </div>
        <div className="web-modal-actions">
          <button type="button" onClick={onCancel}>
            取消
          </button>
          {mode !== 'file' && path && (
            <button type="button" className="web-primary" onClick={() => onPick(path)}>
              {confirmLabel}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

function parentPath(path: string): string {
  const sep = path.includes('\\') && !path.includes('/') ? '\\' : '/';
  const trimmed = path.replace(/[\\/]+$/, '');
  const idx = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'));
  if (idx < 0) {
    return sep;
  }
  if (idx === 0) {
    return '/';
  }
  const parent = trimmed.slice(0, idx);
  return /^[a-zA-Z]:$/.test(parent) ? `${parent}\\` : parent;
}

function isWorkspaceFile(name: string): boolean {
  return name.toLowerCase().endsWith('.code-workspace');
}
