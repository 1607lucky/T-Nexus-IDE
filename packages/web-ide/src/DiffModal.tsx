import React, { useEffect, useMemo, useState } from 'react';
import { createTwoFilesPatch } from 'diff';
import { html as diff2htmlRender } from 'diff2html';
import { ColorSchemeType } from 'diff2html/lib/types';
import 'diff2html/bundles/css/diff2html.min.css';
import type { CheckpointBadge } from '@chat/types';
import { CheckIcon, CloseIcon, ExternalIcon, UndoIcon } from './Icons';

export interface FileDiffData {
  checkpointId: string;
  filePath: string;
  original: string;
  modified: string;
}

interface DiffModalProps {
  diff: FileDiffData | null;
  checkpoints: CheckpointBadge[];
  theme: 'dark' | 'light';
  onClose: () => void;
  onSelectCheckpoint: (cp: CheckpointBadge) => void;
  onOpenInEditor: (filePath: string) => void;
  onUndo: (checkpointId: string) => void;
  onKeep: (checkpointId: string) => void;
}

export const DiffModal: React.FC<DiffModalProps> = ({
  diff,
  checkpoints,
  theme,
  onClose,
  onSelectCheckpoint,
  onOpenInEditor,
  onUndo,
  onKeep,
}) => {
  const [format, setFormat] = useState<'side-by-side' | 'line-by-line'>('side-by-side');

  useEffect(() => {
    if (!diff) {
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [diff, onClose]);

  const navItems = useMemo(() => checkpoints.filter((c) => Boolean(c.filePath)), [checkpoints]);
  const currentIdx = diff ? navItems.findIndex((c) => c.checkpointId === diff.checkpointId) : -1;

  const { markup, stats } = useMemo(() => {
    if (!diff) {
      return { markup: '', stats: { added: 0, removed: 0 } };
    }
    const patch = createTwoFilesPatch(
      diff.filePath,
      diff.filePath,
      diff.original,
      diff.modified,
      '修改前',
      '修改后',
      { context: 3 }
    );
    let added = 0;
    let removed = 0;
    for (const line of patch.split('\n')) {
      if (line.startsWith('+') && !line.startsWith('+++')) {
        added += 1;
      } else if (line.startsWith('-') && !line.startsWith('---')) {
        removed += 1;
      }
    }
    const rendered = diff2htmlRender(patch, {
      drawFileList: false,
      matching: 'lines',
      outputFormat: format,
      colorScheme: theme === 'dark' ? ColorSchemeType.DARK : ColorSchemeType.LIGHT,
    });
    return { markup: rendered, stats: { added, removed } };
  }, [diff, format, theme]);

  if (!diff) {
    return null;
  }

  return (
    <div className="tn-modal-backdrop" role="dialog" aria-label="文件变更审阅" onClick={onClose}>
      <div className="tn-modal tn-diff-modal" onClick={(e) => e.stopPropagation()}>
        <div className="tn-diff-head">
          <div className="tn-diff-title-wrap">
            {navItems.length > 1 && currentIdx >= 0 && (
              <div className="tn-diff-nav">
                <button
                  type="button"
                  className="tn-btn-subtle"
                  disabled={currentIdx <= 0}
                  onClick={() => onSelectCheckpoint(navItems[currentIdx - 1])}
                >
                  ‹
                </button>
                <span className="tn-diff-nav-pos">
                  {currentIdx + 1}/{navItems.length}
                </span>
                <button
                  type="button"
                  className="tn-btn-subtle"
                  disabled={currentIdx >= navItems.length - 1}
                  onClick={() => onSelectCheckpoint(navItems[currentIdx + 1])}
                >
                  ›
                </button>
              </div>
            )}
            <strong className="tn-truncate" title={diff.filePath}>
              {diff.filePath}
            </strong>
            <span className="tn-diff-stat-add">+{stats.added}</span>
            <span className="tn-diff-stat-del">-{stats.removed}</span>
          </div>
          <div className="tn-diff-tools">
            <button
              type="button"
              className={`tn-btn-subtle${format === 'side-by-side' ? ' active' : ''}`}
              onClick={() => setFormat('side-by-side')}
            >
              分栏对比
            </button>
            <button
              type="button"
              className={`tn-btn-subtle${format === 'line-by-line' ? ' active' : ''}`}
              onClick={() => setFormat('line-by-line')}
            >
              行内对比
            </button>
            <button
              type="button"
              className="tn-btn-subtle"
              onClick={() => onOpenInEditor(diff.filePath)}
            >
              <ExternalIcon size={13} />
              <span>本地打开</span>
            </button>
            {diff.checkpointId && (
              <>
                <button
                  type="button"
                  className="tn-btn-subtle"
                  onClick={() => {
                    onUndo(diff.checkpointId);
                    onClose();
                  }}
                >
                  <UndoIcon size={13} />
                  <span>回滚</span>
                </button>
                <button
                  type="button"
                  className="tn-btn-primary"
                  onClick={() => {
                    onKeep(diff.checkpointId);
                    onClose();
                  }}
                >
                  <CheckIcon size={13} />
                  <span>保留</span>
                </button>
              </>
            )}
            <button type="button" className="tn-icon-ghost" aria-label="关闭" onClick={onClose}>
              <CloseIcon size={15} />
            </button>
          </div>
        </div>
        {diff.original === diff.modified ? (
          <div className="tn-diff-empty">文件内容无差异</div>
        ) : (
          <div className="tn-diff-body" dangerouslySetInnerHTML={{ __html: markup }} />
        )}
      </div>
    </div>
  );
};
