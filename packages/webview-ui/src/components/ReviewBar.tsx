import React from 'react';
import { postToExtension } from '../services/vscode';
import { CheckpointBadge } from '../types';

interface ReviewBarProps {
  items: CheckpointBadge[];
  onUndo: (checkpointId: string) => void;
  onKeepAll: () => void;
}

export const ReviewBar: React.FC<ReviewBarProps> = ({ items, onUndo, onKeepAll }) => {
  if (items.length === 0) {
    return null;
  }

  return (
    <div className="tnexus-review-bar">
      <div className="tnexus-review-head">
        <span>{items.length} file edit(s) to review</span>
        <button type="button" className="tnexus-ghost-btn" onClick={onKeepAll}>
          Keep All
        </button>
      </div>
      <div className="tnexus-review-list">
        {items.map((item) => {
          const label = item.filePath || item.summary;
          return (
            <div key={item.checkpointId} className="tnexus-review-row">
              <button
                type="button"
                className="tnexus-review-file"
                title={`Open ${label}`}
                onClick={() => {
                  if (item.filePath) {
                    postToExtension('editor/openFile', { filePath: item.filePath });
                  }
                }}
              >
                {label}
              </button>
              <button
                type="button"
                className="tnexus-ghost-btn"
                onClick={() => onUndo(item.checkpointId)}
              >
                Undo
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
};
