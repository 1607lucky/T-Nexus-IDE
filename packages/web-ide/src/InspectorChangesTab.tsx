import React, { useMemo } from 'react';
import { postToHost } from '@chat/services/host';
import type { CheckpointBadge, OpenChatTab, TodoView } from '@chat/types';
import type { CustomEditor } from './api';
import { CheckIcon, UndoIcon } from './Icons';
import { OpenWithMenu } from './OpenWithMenu';

interface InspectorChangesTabProps {
  checkpoints: CheckpointBadge[];
  todos: TodoView[];
  activeTab?: OpenChatTab;
  preferredEditor?: string;
  customEditors: CustomEditor[];
  onSaveCustomEditors: (next: CustomEditor[]) => void;
  onOpenPath: (path?: string, editor?: string, label?: string) => void;
  onUndoCheckpoint: (id: string) => void;
  onKeepCheckpoint: (id: string) => void;
  onKeepAll: () => void;
}

interface GroupedChange {
  key: string;
  filePath: string;
  fileName: string;
  dirPath: string;
  action: string;
  insertions: number;
  deletions: number;
  checkpoints: CheckpointBadge[];
  latest: CheckpointBadge;
}

type NormalizedTodoStatus = 'completed' | 'in_progress' | 'pending';

function normalizeTodoStatus(raw: string): NormalizedTodoStatus {
  const s = (raw || '').trim().toLowerCase();
  if (s === 'completed' || s === 'complete' || s === 'done' || s === 'finished') {
    return 'completed';
  }
  if (s === 'in_progress' || s === 'in-progress' || s === 'running' || s === 'active') {
    return 'in_progress';
  }
  return 'pending';
}

function splitPath(raw: string): { fileName: string; dirPath: string } {
  const parts = raw.split('/').filter(Boolean);
  if (parts.length === 0) {
    return { fileName: raw || '未命名文件', dirPath: '' };
  }
  const fileName = parts[parts.length - 1];
  const dirParts = parts.slice(0, -1);
  const dirPath = dirParts.length <= 2 ? dirParts.join('/') : `…/${dirParts.slice(-2).join('/')}`;
  return { fileName, dirPath };
}

function actionMeta(action?: string): { label: string; cls: string } {
  switch ((action || '').toLowerCase()) {
    case 'create':
    case 'created':
    case 'add':
      return { label: '新增', cls: 'add' };
    case 'delete':
    case 'deleted':
      return { label: '删除', cls: 'del' };
    case 'rename':
    case 'renamed':
      return { label: '重命名', cls: 'mod' };
    default:
      return { label: '修改', cls: 'mod' };
  }
}

function groupCheckpoints(checkpoints: CheckpointBadge[]): GroupedChange[] {
  const byKey = new Map<string, GroupedChange>();
  for (const cp of checkpoints) {
    const key = cp.filePath || cp.checkpointId;
    const existing = byKey.get(key);
    if (existing) {
      existing.checkpoints.push(cp);
      existing.latest = cp;
      existing.insertions += cp.insertions ?? 0;
      existing.deletions += cp.deletions ?? 0;
      if (cp.action) {
        existing.action = cp.action;
      }
    } else {
      const filePath = cp.filePath || cp.summary;
      const { fileName, dirPath } = splitPath(filePath);
      byKey.set(key, {
        key,
        filePath,
        fileName,
        dirPath,
        action: cp.action || 'modify',
        insertions: cp.insertions ?? 0,
        deletions: cp.deletions ?? 0,
        checkpoints: [cp],
        latest: cp,
      });
    }
  }
  return Array.from(byKey.values());
}

export const InspectorChangesTab: React.FC<InspectorChangesTabProps> = ({
  checkpoints,
  todos,
  activeTab,
  preferredEditor,
  customEditors,
  onSaveCustomEditors,
  onOpenPath,
  onUndoCheckpoint,
  onKeepCheckpoint,
  onKeepAll,
}) => {
  const groupedChanges = useMemo(() => groupCheckpoints(checkpoints), [checkpoints]);
  const totalIns = groupedChanges.reduce((sum, g) => sum + g.insertions, 0);
  const totalDel = groupedChanges.reduce((sum, g) => sum + g.deletions, 0);

  const normalizedTodos = useMemo(
    () =>
      todos.map((todo, idx) => ({
        ...todo,
        key: `${todo.id || 'todo'}-${idx}`,
        normStatus: normalizeTodoStatus(todo.status),
      })),
    [todos]
  );
  const completedCount = normalizedTodos.filter((t) => t.normStatus === 'completed').length;
  const todoPct =
    normalizedTodos.length > 0 ? Math.round((completedCount / normalizedTodos.length) * 100) : 0;
  const isBusy = Boolean(activeTab?.busy);

  const msgs = activeTab?.messages ?? [];
  const toolCount = msgs.reduce((sum, m) => sum + (m.tools?.length ?? 0), 0);
  const estTokens = Math.round(
    msgs.reduce((sum, m) => sum + m.content.length + (m.reasoning?.length ?? 0), 0) / 4
  );

  return (
    <div className="tn-insp-tab-body">
      {normalizedTodos.length > 0 && (
        <section className="tn-insp-section">
          <div className="tn-insp-title">
            <span>任务进度</span>
            <span className="tn-muted-count">
              {completedCount}/{normalizedTodos.length} · {todoPct}%
            </span>
          </div>
          <div
            className="tn-todo-progress"
            role="progressbar"
            aria-valuenow={todoPct}
            aria-valuemin={0}
            aria-valuemax={100}
          >
            <div className="tn-todo-progress-fill" style={{ width: `${todoPct}%` }} />
          </div>
          <div className="tn-todo-list">
            {normalizedTodos.map((todo) => {
              const live = todo.normStatus === 'in_progress' && isBusy;
              const cls = live
                ? 'in_progress'
                : todo.normStatus === 'completed'
                  ? 'completed'
                  : 'pending';
              const mark = cls === 'completed' ? '✓' : live ? '●' : '○';
              return (
                <div key={todo.key} className={`tn-todo-item status-${cls}`}>
                  <span className="tn-todo-mark" aria-hidden="true">
                    {mark}
                  </span>
                  <span className="tn-todo-content">{todo.content}</span>
                </div>
              );
            })}
          </div>
        </section>
      )}

      <section className="tn-insp-section">
        <div className="tn-insp-title">
          <span className="tn-insp-title-left">
            <span>AI 文件改动 ({groupedChanges.length})</span>
            {(totalIns > 0 || totalDel > 0) && (
              <span className="tn-diff-stats">
                {totalIns > 0 && <span className="diff-ins">+{totalIns}</span>}
                {totalDel > 0 && <span className="diff-del">-{totalDel}</span>}
              </span>
            )}
          </span>
          {checkpoints.length > 0 && (
            <button type="button" className="tn-link-btn" onClick={onKeepAll}>
              全部保留
            </button>
          )}
        </div>
        {groupedChanges.length === 0 ? (
          <div className="tn-insp-empty">当前会话暂无待审阅的 AI 文件改动。</div>
        ) : (
          <div className="tn-insp-list">
            {groupedChanges.map((group) => {
              const badge = actionMeta(group.action);
              return (
                <div key={group.key} className="tn-change-card">
                  <button
                    type="button"
                    className="tn-change-file"
                    title={`${group.filePath}（点击查看 Diff）`}
                    onClick={() => {
                      const baseline = group.checkpoints[0] ?? group.latest;
                      if (baseline.filePath) {
                        postToHost('checkpoint/diff', {
                          checkpointId: baseline.checkpointId,
                          filePath: baseline.filePath,
                        });
                      }
                    }}
                  >
                    <div className="tn-change-file-top">
                      <span className={`tn-change-badge ${badge.cls}`}>{badge.label}</span>
                      <span className="tn-change-name tn-truncate">{group.fileName}</span>
                      {group.checkpoints.length > 1 && (
                        <span className="tn-change-edits">×{group.checkpoints.length}</span>
                      )}
                      {(group.insertions > 0 || group.deletions > 0) && (
                        <span className="tn-diff-stats">
                          {group.insertions > 0 && (
                            <span className="diff-ins">+{group.insertions}</span>
                          )}
                          {group.deletions > 0 && (
                            <span className="diff-del">-{group.deletions}</span>
                          )}
                        </span>
                      )}
                    </div>
                    {group.dirPath && (
                      <div className="tn-change-dir tn-truncate">{group.dirPath}</div>
                    )}
                  </button>
                  <div className="tn-change-actions">
                    <OpenWithMenu
                      variant="split-mini"
                      preferredEditor={preferredEditor}
                      customEditors={customEditors}
                      onQuickOpen={() => onOpenPath(group.latest.filePath)}
                      onOpen={(editor, label) => onOpenPath(group.latest.filePath, editor, label)}
                      onSaveCustomEditors={onSaveCustomEditors}
                    />
                    <button
                      type="button"
                      className="tn-mini-btn"
                      onClick={() => {
                        [...group.checkpoints]
                          .reverse()
                          .forEach((cp) => onUndoCheckpoint(cp.checkpointId));
                      }}
                    >
                      <UndoIcon size={11} />
                      <span>回滚</span>
                    </button>
                    <button
                      type="button"
                      className="tn-mini-btn"
                      onClick={() => {
                        group.checkpoints.forEach((cp) => onKeepCheckpoint(cp.checkpointId));
                      }}
                    >
                      <CheckIcon size={11} />
                      <span>保留</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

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
