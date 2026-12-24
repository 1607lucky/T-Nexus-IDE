import React, { useEffect, useRef, useState } from 'react';
import { useT } from '../i18n';
import { postToHost } from '../services/host';
import { ContextAttachment, SlashCommandItem } from '../types';
import { ingestFiles } from './fileIngest';
export { QueuedStrip } from './QueuedStrip';

function postOpen(att: ContextAttachment): void {
  postToHost('editor/openFile', {
    filePath: att.filePath.replace(/\/$/, ''),
    startLine: att.startLine,
  });
}

export function handlePasteFiles(
  e: React.ClipboardEvent<HTMLTextAreaElement>,
  onAddImage: (name: string, dataUrl: string) => void,
  onAddFile: (path: string, content?: string) => void
): boolean {
  const files = Array.from(e.clipboardData.files);
  if (files.length === 0) {
    return false;
  }
  e.preventDefault();
  return ingestFiles(files, { onAddImage, onAddFile });
}

export function handleDropFiles(
  e: React.DragEvent<HTMLElement>,
  onAddImage: (name: string, dataUrl: string) => void,
  onAddFile: (path: string, content?: string) => void
): void {
  e.preventDefault();
  ingestFiles(e.dataTransfer.files, { onAddImage, onAddFile });
}

interface ContextChipsProps {
  attachments: ContextAttachment[];
  onRemove: (id: string) => void;
  onExpandPaste?: (att: ContextAttachment) => void;
}

export const ContextChips: React.FC<ContextChipsProps> = ({
  attachments,
  onRemove,
  onExpandPaste,
}) => {
  const [previewImg, setPreviewImg] = useState<{ src: string; alt: string } | null>(null);

  useEffect(() => {
    if (!previewImg) {
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPreviewImg(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [previewImg]);

  if (attachments.length === 0) {
    return null;
  }

  return (
    <>
      <div className="tnexus-chips">
        {attachments.map((att) => {
          const isPaste = att.kind === 'snippet' && att.filePath === 'clipboard';
          const label = isPaste
            ? `粘贴内容 (${att.content?.split('\n').length ?? 1} 行)`
            : att.kind === 'snippet' && att.startLine && att.endLine
              ? `${att.filePath} L${att.startLine}-${att.endLine}`
              : att.kind === 'image'
                ? att.filePath
                : `@${att.filePath}`;
          return (
            <span
              key={att.id}
              className="tnexus-chip"
              title={isPaste ? '点击展开到输入框编辑' : att.filePath}
            >
              {att.kind === 'image' && att.dataUrl && (
                <img className="tnexus-chip-thumb" src={att.dataUrl} alt={att.filePath} />
              )}
              <button
                type="button"
                className="tnexus-chip-label"
                onClick={() => {
                  if (att.kind === 'image' && att.dataUrl) {
                    setPreviewImg({ src: att.dataUrl, alt: att.filePath });
                  } else if (isPaste && onExpandPaste) {
                    onExpandPaste(att);
                  } else if (
                    att.kind === 'file' ||
                    att.kind === 'snippet' ||
                    att.kind === 'folder'
                  ) {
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

      {previewImg && (
        <div
          className="tnexus-img-lightbox"
          role="dialog"
          aria-label="图片预览"
          onClick={() => setPreviewImg(null)}
        >
          <img src={previewImg.src} alt={previewImg.alt} onClick={(e) => e.stopPropagation()} />
        </div>
      )}
    </>
  );
};

export const SlashMenu: React.FC<{
  commands: SlashCommandItem[];
  activeIndex?: number;
  onPick: (cmd: SlashCommandItem) => void;
}> = ({ commands, activeIndex = 0, onPick }) => {
  const listRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const activeEl = listRef.current?.querySelector('.tnexus-mention-item.active');
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex]);

  return (
    <div ref={listRef} className="tnexus-mention-menu" role="listbox">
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
};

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

export function flattenMentionFiles(files: string[]): string[] {
  return groupMentions(files, { context: '', folders: '', docs: '', files: '' }).flatMap(
    (g) => g.items
  );
}

export const MentionMenu: React.FC<{
  files: string[];
  activeIndex?: number;
  onPick: (file: string) => void;
}> = ({ files, activeIndex = 0, onPick }) => {
  const t = useT();
  const listRef = useRef<HTMLDivElement>(null);
  const groups = groupMentions(files, {
    context: t('mentionContext'),
    folders: t('mentionFolders'),
    docs: t('mentionDocs'),
    files: t('mentionFiles'),
  });

  useEffect(() => {
    const activeEl = listRef.current?.querySelector('.tnexus-mention-item.active');
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex]);

  let cursor = 0;
  return (
    <div ref={listRef} className="tnexus-mention-menu" role="listbox">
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
