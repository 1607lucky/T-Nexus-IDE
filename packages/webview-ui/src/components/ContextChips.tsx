import React from 'react';
import { ContextAttachment } from '../types';

interface ContextChipsProps {
  attachments: ContextAttachment[];
  onRemove: (id: string) => void;
}

export const ContextChips: React.FC<ContextChipsProps> = ({ attachments, onRemove }) => {
  if (attachments.length === 0) {
    return null;
  }

  return (
    <div className="tnexus-chips">
      {attachments.map((att) => {
        const label =
          att.kind === 'snippet' && att.startLine && att.endLine
            ? `${att.filePath} L${att.startLine}-${att.endLine}`
            : `@${att.filePath}`;
        return (
          <span key={att.id} className="tnexus-chip" title={att.filePath}>
            <span className="tnexus-chip-label">{label}</span>
            <button
              type="button"
              className="tnexus-chip-rm"
              aria-label={`Remove ${label}`}
              onClick={() => onRemove(att.id)}
            >
              ×
            </button>
          </span>
        );
      })}
    </div>
  );
};
