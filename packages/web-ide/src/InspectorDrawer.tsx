import React from 'react';
import { postToExtension } from '@chat/services/vscode';
import type { CheckpointBadge, OpenChatTab, TodoView } from '@chat/types';
import { WorkspaceState } from './api';
import type { FileDiffData } from './DiffModal';
import { GitPanel, QuickRunnerSection } from './GitPanel';
import {
  CheckIcon,
  CloseIcon,
  ExternalIcon,
  FolderIcon,
  RefreshIcon,
  UndoIcon,
  WorkspaceIcon,
} from './Icons';

interface InspectorDrawerProps {
  open: boolean;
  workspace: WorkspaceState | null;
  checkpoints: CheckpointBadge[];
  todos: TodoView[];
  indexing: boolean;
  indexLabel: string;
  activeTab?: OpenChatTab;
  onClose: () => void;
  onOpenPath: (path?: string) => void;
  onUndoCheckpoint: (id: string) => void;
  onKeepCheckpoint: (id: string) => void;
  onKeepAll: () => void;
  onReindex: () => void;
  onOpenDiff: (diff: FileDiffData) => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

export const InspectorDrawer: React.FC<InspectorDrawerProps> = (p) => {
  if (!p.open) {
    return null;
  }

  const isWs = Boolean(p.workspace?.workspace_file);
  const fullPath = p.workspace?.workspace_file ?? p.workspace?.primary ?? '';
  const completedCount = p.todos.filter((t) => t.status === 'completed').length;
  const msgs = p.activeTab?.messages ?? [];
  const toolCount = msgs.reduce((sum, m) => sum + (m.tools?.length ?? 0), 0);
  const estTokens = Math.round(
    msgs.reduce((sum, m) => sum + m.content.length + (m.reasoning?.length ?? 0), 0) / 4
  );

  return (
    <aside className="tn-inspector" aria-label="会话检查器">
      <div className="tn-inspector-head">
        <span>检查器</span>
        <button type="button" className="tn-icon-ghost" aria-label="收起检查器" onClick={p.onClose}>
          <CloseIcon size={14} />
        </button>
      </div>

      <div className="tn-inspector-scroll">
        <section className="tn-insp-section">
          <div className="tn-insp-title">
            <span>本次变更 ({p.checkpoints.length})</span>
            {p.checkpoints.length > 0 && (
              <button type="button" className="tn-link-btn" onClick={p.onKeepAll}>
                全部保留
              </button>
            )}
          </div>
          {p.checkpoints.length === 0 ? (
            <div className="tn-insp-empty">本会话暂无待审阅的文件改动。</div>
          ) : (
            <div className="tn-insp-list">
              {p.checkpoints.map((cp) => (
                <div key={cp.checkpointId} className="tn-change-card">
                  <button
                    type="button"
                    className="tn-change-file"
                    title="查看文件 Diff 变更"
                    onClick={() => {
                      if (cp.filePath) {
                        postToExtension('checkpoint/diff', {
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
                      onClick={() => p.onOpenPath(cp.filePath)}
                    >
                      <ExternalIcon size={11} />
                      <span>本地打开</span>
                    </button>
                    <button
                      type="button"
                      className="tn-mini-btn"
                      onClick={() => p.onUndoCheckpoint(cp.checkpointId)}
                    >
                      <UndoIcon size={11} />
                      <span>回滚</span>
                    </button>
                    <button
                      type="button"
                      className="tn-mini-btn"
                      onClick={() => p.onKeepCheckpoint(cp.checkpointId)}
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

        <GitPanel
          workspaceKey={p.workspace?.primary ?? ''}
          onOpenDiff={p.onOpenDiff}
          onNotify={p.onNotify}
        />

        <QuickRunnerSection workspaceKey={p.workspace?.primary ?? ''} />

        <section className="tn-insp-section">
          <div className="tn-insp-title">
            <span>任务清单</span>
            {p.todos.length > 0 && (
              <span className="tn-muted-count">
                {completedCount}/{p.todos.length}
              </span>
            )}
          </div>
          {p.todos.length === 0 ? (
            <div className="tn-insp-empty">Agent 生成多步任务时将在此展示进度。</div>
          ) : (
            <div className="tn-todo-list">
              {p.todos.map((todo) => (
                <div key={todo.id} className={`tn-todo-item status-${todo.status}`}>
                  <span className="tn-todo-dot" />
                  <span>{todo.content}</span>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="tn-insp-section">
          <div className="tn-insp-title">
            <span>上下文与索引</span>
            <button
              type="button"
              className="tn-link-btn"
              disabled={p.indexing || !fullPath}
              onClick={p.onReindex}
            >
              <RefreshIcon size={11} />
              <span>{p.indexing ? '索引中' : '重建'}</span>
            </button>
          </div>
          {fullPath ? (
            <div className="tn-context-box">
              <div className="tn-context-kind">
                {isWs ? <WorkspaceIcon size={13} /> : <FolderIcon size={13} />}
                <span>{isWs ? '工作空间' : '项目目录'}</span>
              </div>
              <div className="tn-context-path">{fullPath}</div>
              {p.indexLabel && <div className="tn-context-meta">{p.indexLabel}</div>}
              {msgs.length > 0 && (
                <div className="tn-context-meta">
                  消息 {msgs.length} 条 · 工具调用 {toolCount} 次 · 约{' '}
                  {estTokens >= 1000 ? `${(estTokens / 1000).toFixed(1)}k` : estTokens} tokens
                </div>
              )}
              <button
                type="button"
                className="tn-btn-subtle tn-btn-block"
                onClick={() => p.onOpenPath()}
              >
                <ExternalIcon size={13} />
                <span>在本地编辑器中打开</span>
              </button>
            </div>
          ) : (
            <div className="tn-insp-empty">尚未选择项目或工作空间。</div>
          )}
        </section>
      </div>
    </aside>
  );
};
