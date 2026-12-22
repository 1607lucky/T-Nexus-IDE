import React from 'react';
import { postToHost } from '@chat/services/host';
import type { CheckpointBadge, OpenChatTab, TodoView } from '@chat/types';
import { CheckIcon, ExternalIcon, UndoIcon } from './Icons';

interface InspectorChangesTabProps {
  checkpoints: CheckpointBadge[];
  todos: TodoView[];
  activeTab?: OpenChatTab;
  onOpenPath: (path?: string) => void;
  onUndoCheckpoint: (id: string) => void;
  onKeepCheckpoint: (id: string) => void;
  onKeepAll: () => void;
}

export const InspectorChangesTab: React.FC<InspectorChangesTabProps> = ({
  checkpoints,
  todos,
  activeTab,
  onOpenPath,
  onUndoCheckpoint,
  onKeepCheckpoint,
  onKeepAll,
}) => {
  const completedCount = todos.filter((t) => t.status === 'completed').length;
  const msgs = activeTab?.messages ?? [];
  const toolCount = msgs.reduce((sum, m) => sum + (m.tools?.length ?? 0), 0);
  const estTokens = Math.round(
    msgs.reduce((sum, m) => sum + m.content.length + (m.reasoning?.length ?? 0), 0) / 4
  );

  return (
    <div className="tn-insp-tab-body">
      <section className="tn-insp-section">
        <div className="tn-insp-title">
          <span>AI 文件改动 ({checkpoints.length})</span>
          {checkpoints.length > 0 && (
            <button type="button" className="tn-link-btn" onClick={onKeepAll}>
              全部保留
            </button>
          )}
        </div>
        {checkpoints.length === 0 ? (
          <div className="tn-insp-empty">当前会话暂无待审阅的 AI 文件改动。</div>
        ) : (
          <div className="tn-insp-list">
            {checkpoints.map((cp) => (
              <div key={cp.checkpointId} className="tn-change-card">
                <button
                  type="button"
                  className="tn-change-file"
                  title="查看文件 Diff 变更"
                  onClick={() => {
                    if (cp.filePath) {
                      postToHost('checkpoint/diff', {
                        checkpointId: cp.checkpointId,
                        filePath: cp.filePath,
                      });
                    }
                  }}
                >
                  <span className="tn-truncate">{cp.filePath || cp.summary}</span>
                </button>
                <div className="tn-change-actions">
                  <button
                    type="button"
                    className="tn-mini-btn"
                    onClick={() => onOpenPath(cp.filePath)}
                  >
                    <ExternalIcon size={11} />
                    <span>打开</span>
                  </button>
                  <button
                    type="button"
                    className="tn-mini-btn"
                    onClick={() => onUndoCheckpoint(cp.checkpointId)}
                  >
                    <UndoIcon size={11} />
                    <span>回滚</span>
                  </button>
                  <button
                    type="button"
                    className="tn-mini-btn"
                    onClick={() => onKeepCheckpoint(cp.checkpointId)}
                  >
                    <CheckIcon size={11} />
                    <span>保留</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {todos.length > 0 && (
        <section className="tn-insp-section">
          <div className="tn-insp-title">
            <span>任务进度</span>
            <span className="tn-muted-count">
              {completedCount}/{todos.length}
            </span>
          </div>
          <div className="tn-todo-list">
            {todos.map((todo) => (
              <div key={todo.id} className={`tn-todo-item status-${todo.status}`}>
                <span className="tn-todo-dot" />
                <span>{todo.content}</span>
              </div>
            ))}
          </div>
        </section>
      )}

      {msgs.length > 0 && (
        <div className="tn-session-meta-bar">
          <span>消息 {msgs.length}</span>
          <span>·</span>
          <span>工具 {toolCount}</span>
          <span>·</span>
          <span>
            ≈ {estTokens >= 1000 ? `${(estTokens / 1000).toFixed(1)}k` : estTokens} tokens
          </span>
        </div>
      )}
    </div>
  );
};
