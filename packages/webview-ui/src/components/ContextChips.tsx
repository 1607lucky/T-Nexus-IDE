import React from 'react';
import { useT } from '../i18n';
import { postToExtension } from '../services/vscode';
import { ContextAttachment, QueuedPrompt, SlashCommandItem } from '../types';

function postOpen(att: ContextAttachment): void {
  postToExtension('editor/openFile', {
    filePath: att.filePath.replace(/\/$/, ''),
    startLine: att.startLine,
  });
}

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
  handleDropFiles(e, onAddImage, () => undefined);
}

export function handleDropFiles(
  e: React.DragEvent<HTMLElement>,
  onAddImage: (name: string, dataUrl: string) => void,
  onAddFile: (path: string) => void
): void {
  e.preventDefault();
  const files = Array.from(e.dataTransfer.files);
  readImageFiles(files, onAddImage);
  for (const file of files) {
    if (!file.type.startsWith('image/')) {
      const rel = (file as File & { path?: string }).path || file.name;
      if (rel) {
        onAddFile(rel);
      }
    }
  }
}

export const QueuedStrip: React.FC<{
  items: QueuedPrompt[];
  onRemove: (idx: number) => void;
  onEdit: (idx: number, text: string) => void;
  onMove: (from: number, to: number) => void;
}> = ({ items, onRemove, onEdit, onMove }) => (
  <div className="tnexus-queue-strip">
    {items.map((q, idx) => (
      <div
        key={`${idx}-${q.text.slice(0, 12)}`}
        className="tnexus-queue-item"
        draggable
        onDragStart={(e) => e.dataTransfer.setData('text/plain', String(idx))}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          const from = Number(e.dataTransfer.getData('text/plain'));
          if (!Number.isNaN(from)) {
            onMove(from, idx);
          }
        }}
      >
        <input
          className="tnexus-queue-text"
          value={q.text}
          onChange={(e) => onEdit(idx, e.target.value)}
        />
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
            <button
              type="button"
              className="tnexus-chip-label"
              onClick={() => {
                if (att.kind === 'file' || att.kind === 'snippet' || att.kind === 'folder') {
                  postOpen(att);
                }
              }}
            >
              {label}
            </button>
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

export const SlashMenu: React.FC<{
  commands: SlashCommandItem[];
  activeIndex?: number;
  onPick: (cmd: SlashCommandItem) => void;
}> = ({ commands, activeIndex = 0, onPick }) => (
  <div className="tnexus-mention-menu" role="listbox">
    {commands.map((cmd, idx) => (
      <button
        key={cmd.name}
        type="button"
        className={`tnexus-mention-item tnexus-slash-item${idx === activeIndex ? ' active' : ''}`}
        onClick={() => onPick(cmd)}
      >
        <strong>/{cmd.name}</strong>
        <span className="tnexus-slash-desc">{cmd.description}</span>
      </button>
    ))}
  </div>
);

const BUILTIN_MENTIONS = new Set([
  'diagnostics',
  'git',
  'symbols',
  'rules',
  'terminal',
  'web',
  'browser',
  'codebase',
  'past:recent',
  'blame',
  'git:commit',
  'git:branch',
]);

export const MentionMenu: React.FC<{
  files: string[];
  activeIndex?: number;
  onPick: (file: string) => void;
}> = ({ files, activeIndex = 0, onPick }) => {
  const t = useT();
  const groups = groupMentions(files, {
    context: t('mentionContext'),
    folders: t('mentionFolders'),
    docs: t('mentionDocs'),
    files: t('mentionFiles'),
  });
  let cursor = 0;
  return (
    <div className="tnexus-mention-menu" role="listbox">
      {groups.map((group) => (
        <div key={group.title} className="tnexus-mention-group">
          <div className="tnexus-mention-label">{group.title}</div>
          {group.items.map((file) => {
            const idx = cursor;
            cursor += 1;
            return (
              <button
                key={file}
                type="button"
                className={`tnexus-mention-item${idx === activeIndex ? ' active' : ''}`}
                onClick={() => onPick(file)}
              >
                <span className="tnexus-mention-icon">{mentionIcon(file)}</span>
                <span className="tnexus-mention-path">{file}</span>
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
};

function groupMentions(
  files: string[],
  titles: { context: string; folders: string; docs: string; files: string }
): Array<{ title: string; items: string[] }> {
  const context: string[] = [];
  const folders: string[] = [];
  const docs: string[] = [];
  const rest: string[] = [];
  for (const file of files) {
    if (BUILTIN_MENTIONS.has(file) || file.startsWith('past:')) {
      context.push(file);
    } else if (file.endsWith('/')) {
      folders.push(file);
    } else if (file.startsWith('doc:') || file.startsWith('notepad:')) {
      docs.push(file);
    } else {
      rest.push(file);
    }
  }
  return [
    { title: titles.context, items: context },
    { title: titles.folders, items: folders },
    { title: titles.docs, items: docs },
    { title: titles.files, items: rest },
  ].filter((g) => g.items.length > 0);
}

function mentionIcon(file: string): string {
  if (BUILTIN_MENTIONS.has(file) || file.startsWith('past:')) {
    return '@';
  }
  if (file.endsWith('/')) {
    return '▸';
  }
  return '·';
}
