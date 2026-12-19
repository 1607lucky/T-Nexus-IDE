import React from 'react';
import { ContextAttachment } from '../types';

const MAX_IMAGE_BYTES = 2 * 1024 * 1024;

export function readImageFiles(
  files: FileList | File[],
  onAddImage: (name: string, dataUrl: string) => void
): void {
  for (const file of Array.from(files)) {
    if (!file.type.startsWith('image/') || file.size > MAX_IMAGE_BYTES) {
      continue;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        onAddImage(file.name || 'pasted-image.png', reader.result);
      }
    };
    reader.readAsDataURL(file);
  }
}

export function handlePasteImages(
  e: React.ClipboardEvent<HTMLTextAreaElement>,
  onAddImage: (name: string, dataUrl: string) => void
): void {
  const imgs = Array.from(e.clipboardData.files).filter((f) => f.type.startsWith('image/'));
  if (imgs.length > 0) {
    e.preventDefault();
    readImageFiles(imgs, onAddImage);
  }
}

export function handleDropImages(
  e: React.DragEvent<HTMLElement>,
  onAddImage: (name: string, dataUrl: string) => void
): void {
  e.preventDefault();
  if (e.dataTransfer.files.length > 0) {
    readImageFiles(e.dataTransfer.files, onAddImage);
  }
}

export const QueuedStrip: React.FC<{ items: string[]; onRemove: (idx: number) => void }> = ({
  items,
  onRemove,
}) => (
  <div className="tnexus-queue-strip">
    {items.map((q, idx) => (
      <div key={`${idx}-${q.slice(0, 12)}`} className="tnexus-queue-item">
        <span className="tnexus-queue-text">Queued: {q}</span>
        <button
          type="button"
          className="tnexus-chip-rm"
          aria-label="Remove queued message"
          onClick={() => onRemove(idx)}
        >
          ×
        </button>
      </div>
    ))}
  </div>
);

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
            : att.kind === 'image'
              ? att.filePath
              : `@${att.filePath}`;
        return (
          <span key={att.id} className="tnexus-chip" title={att.filePath}>
            {att.kind === 'image' && att.dataUrl && (
              <img className="tnexus-chip-thumb" src={att.dataUrl} alt={att.filePath} />
            )}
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
