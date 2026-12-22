import React, { useEffect } from 'react';
import { postToHost } from '../services/host';
import type { ChatMessage } from '../types';

interface RecallConfirmModalProps {
  messageId: string | null;
  messages: ChatMessage[];
  onCancel: () => void;
  onConfirm: (messageId: string) => void;
}

export const RecallConfirmModal: React.FC<RecallConfirmModalProps> = ({
  messageId,
  messages,
  onCancel,
  onConfirm,
}) => {
  useEffect(() => {
    if (!messageId) {
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onCancel();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [messageId, onCancel]);

  if (!messageId) {
    return null;
  }

  const idx = messages.findIndex((m) => m.id === messageId);
  if (idx < 0) {
    return null;
  }

  const affectedCps = messages
    .slice(idx + 1)
    .flatMap((m) => m.checkpoints ?? [])
    .filter((cp) => !cp.restored);
  const affectedFiles = Array.from(
    new Set(affectedCps.filter((cp) => cp.filePath).map((cp) => cp.filePath as string))
  );
  const hasChanges = affectedCps.length > 0;

  const confirm = (revertChanges: boolean) => {
    if (revertChanges) {
      const seenFiles = new Set<string>();
      for (const cp of affectedCps) {
        if (cp.filePath) {
          if (seenFiles.has(cp.filePath)) {
            continue;
          }
          seenFiles.add(cp.filePath);
        }
        postToHost('checkpoint/restore', { checkpointId: cp.checkpointId });
      }
    }
    onConfirm(messageId);
  };

  return (
    <div
      className="tnexus-recall-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="撤回编辑确认"
      onClick={onCancel}
    >
      <div className="tnexus-recall-modal" onClick={(e) => e.stopPropagation()}>
        <div className="tnexus-recall-title">撤回此消息并重新编辑？</div>
        {hasChanges ? (
          <>
            <p className="tnexus-recall-desc">
              本轮及后续对话修改了 {affectedFiles.length} 个文件，是否保留已修改的内容？
            </p>
            <div className="tnexus-recall-files">
              {affectedFiles.map((file) => (
                <div key={file} className="tnexus-recall-file" title={file}>
                  {file}
                </div>
              ))}
            </div>
          </>
        ) : (
          <p className="tnexus-recall-desc">
            将撤回此条消息及后续回复，原内容会放回输入框以便重新编辑发送。
          </p>
        )}

        <div className="tnexus-recall-actions">
          <button type="button" className="tnexus-code-btn" onClick={onCancel}>
            取消
          </button>
          {hasChanges ? (
            <>
              <button type="button" className="tnexus-code-btn" onClick={() => confirm(false)}>
                保留改动并撤回
              </button>
              <button
                type="button"
                className="tnexus-code-btn tnexus-code-apply"
                onClick={() => confirm(true)}
              >
                回滚改动并撤回
              </button>
            </>
          ) : (
            <button
              type="button"
              className="tnexus-code-btn tnexus-code-apply"
              onClick={() => confirm(false)}
            >
              确认撤回
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
