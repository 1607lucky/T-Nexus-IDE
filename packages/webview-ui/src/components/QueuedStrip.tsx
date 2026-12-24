import React, { useState } from 'react';
import { QueuedPrompt } from '../types';

export const QueuedStrip: React.FC<{
  items: QueuedPrompt[];
  onRemove: (idx: number) => void;
  onEdit: (idx: number, text: string) => void;
  onMove: (from: number, to: number) => void;
  onSteer?: (idx: number) => void;
}> = ({ items, onRemove, onEdit, onMove, onSteer }) => {
  const [dragIdx, setDragIdx] = useState<number | null>(null);
  const [overIdx, setOverIdx] = useState<number | null>(null);

  if (items.length === 0) {
    return null;
  }

  return (
    <div className="tnexus-queue-tray" role="region" aria-label="待发送队列">
      <div className="tnexus-queue-head">
        <span className="tnexus-queue-title">
          <span className="tnexus-queue-dot" />
          <span>待发送</span>
          <span className="tnexus-queue-count">{items.length}</span>
        </span>
        <span className="tnexus-queue-hint">本轮结束后自动发送</span>
      </div>
      <div className="tnexus-queue-list">
        {items.map((q, idx) => (
          <div
            key={`${idx}-${q.text.slice(0, 16)}`}
            className={`tnexus-queue-row${dragIdx === idx ? ' dragging' : ''}${
              overIdx === idx && dragIdx !== idx ? ' drag-over' : ''
            }`}
            draggable
            onDragStart={(e) => {
              setDragIdx(idx);
              e.dataTransfer.setData('text/plain', String(idx));
            }}
            onDragOver={(e) => {
              e.preventDefault();
              if (overIdx !== idx) {
                setOverIdx(idx);
              }
            }}
            onDragLeave={() => {
              if (overIdx === idx) {
                setOverIdx(null);
              }
            }}
            onDrop={(e) => {
              e.preventDefault();
              const from = Number(e.dataTransfer.getData('text/plain'));
              setDragIdx(null);
              setOverIdx(null);
              if (!Number.isNaN(from) && from !== idx) {
                onMove(from, idx);
              }
            }}
            onDragEnd={() => {
              setDragIdx(null);
              setOverIdx(null);
            }}
          >
            <span className="tnexus-queue-idx" title="拖拽可调整发送顺序">
              {idx + 1}
            </span>
            <input
              className="tnexus-queue-input"
              value={q.text}
              aria-label={`编辑第 ${idx + 1} 条待发送消息`}
              onChange={(e) => onEdit(idx, e.target.value)}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || e.keyCode === 229) {
                  return;
                }
                if (e.key === 'Enter' || e.key === 'Escape') {
                  e.currentTarget.blur();
                }
              }}
            />
            {q.attachments.length > 0 && (
              <span className="tnexus-queue-att">+{q.attachments.length} 附件</span>
            )}
            <div className="tnexus-queue-actions">
              {onSteer && q.text.trim() && (
                <button
                  type="button"
                  className="tnexus-queue-steer"
                  onClick={() => onSteer(idx)}
                  title="不等待本轮结束，立即插队发送给当前任务"
                >
                  插队
                </button>
              )}
              <button
                type="button"
                className="tnexus-queue-rm"
                aria-label="移除待发送消息"
                title="移除"
                onClick={() => onRemove(idx)}
              >
                ×
              </button>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
