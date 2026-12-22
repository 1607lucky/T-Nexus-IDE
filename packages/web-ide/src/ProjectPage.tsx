import React, { useMemo } from 'react';
import type { OpenChatTab, SavedSessionSummary } from '@chat/types';
import { WorkspaceState, WorkspaceTarget } from './api';
import {
  ExternalIcon,
  FolderIcon,
  PanelLeftIcon,
  PlusIcon,
  SparklesIcon,
  TrashIcon,
  WorkspaceIcon,
} from './Icons';
import type { UnifiedSession } from './sidebarGroups';

interface ProjectPageProps {
  /** Target path; '__unbound__' renders the unbound-chat page. */
  path: string;
  workspace: WorkspaceState | null;
  targets: WorkspaceTarget[];
  tabs: OpenChatTab[];
  sessions: SavedSessionSummary[];
  activeSessionId: string;
  onBack: () => void;
  onNewSession: (presetTarget?: WorkspaceTarget) => void;
  onSelectSession: (item: UnifiedSession) => void;
  onDeleteSession: (id: string) => void;
  onRenameSession: (id: string, title: string) => void;
  onPinSession: (id: string) => void;
  onOpenInEditor: () => void;
  onAddFolder: (() => void) | undefined;
}

interface PageSession {
  id: string;
  title: string;
  busy?: boolean;
  unread?: boolean;
  pendingApproval?: boolean;
  pinned?: boolean;
  createdAt: number;
  isOpenTab: boolean;
}

function sessionTimestamp(id: string): number {
  const match = /^session-(\d+)$/.exec(id);
  return match ? Number(match[1]) : 0;
}

function formatRelativeTime(timestamp: number): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 60) {
    return '刚刚';
  }
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) {
    return `${mins} 分钟前`;
  }
  const hours = Math.floor(mins / 60);
  if (hours < 24) {
    return `${hours} 小时前`;
  }
  const days = Math.floor(hours / 24);
  if (days < 30) {
    return `${days} 天前`;
  }
  return new Date(timestamp).toLocaleDateString();
}

export const ProjectPage: React.FC<ProjectPageProps> = (p) => {
  const isUnbound = p.path === '__unbound__';
  const target = useMemo(() => p.targets.find((t) => t.path === p.path), [p.targets, p.path]);
  const name = isUnbound
    ? '未绑定会话'
    : (target?.name ??
      (p.path.split('/').filter(Boolean).pop() ?? '').replace(/\.code-workspace$/i, ''));
  const isWorkspace = isUnbound ? false : (target?.kind ?? p.path).endsWith('.code-workspace');

  const items: PageSession[] = useMemo(() => {
    const inScope = (targetPath: string | undefined | null) =>
      isUnbound ? !targetPath : targetPath === p.path;
    const merged = new Map<string, PageSession>();
    for (const s of p.sessions) {
      if (!inScope(s.target?.path)) {
        continue;
      }
      merged.set(s.id, {
        id: s.id,
        title: s.title,
        pinned: s.pinned,
        createdAt: sessionTimestamp(s.id) || s.updatedAt,
        isOpenTab: false,
      });
    }
    for (const t of p.tabs) {
      if (!inScope(t.target?.path ?? (merged.has(t.id) ? p.path : undefined))) {
        continue;
      }
      merged.set(t.id, {
        id: t.id,
        title: t.title || merged.get(t.id)?.title || '新对话',
        busy: t.busy,
        unread: t.unread,
        pendingApproval: t.messages.some((m) => m.approvals?.some((a) => !a.decision)),
        pinned: merged.get(t.id)?.pinned,
        createdAt: merged.get(t.id)?.createdAt ?? sessionTimestamp(t.id),
        isOpenTab: true,
      });
    }
    return Array.from(merged.values()).sort(
      (a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || b.createdAt - a.createdAt
    );
  }, [p.sessions, p.tabs, p.path, isUnbound]);

  const stats = useMemo(
    () => ({
      running: items.filter((i) => i.busy).length,
      approvals: items.filter((i) => i.pendingApproval).length,
      unread: items.filter((i) => i.unread && !i.pendingApproval).length,
    }),
    [items]
  );

  return (
    <div className="tn-project-page">
      <header className="tn-project-head">
        <button
          type="button"
          className="tn-icon-ghost"
          title="返回"
          onClick={p.onBack}
          aria-label="返回"
        >
          <PanelLeftIcon size={15} />
        </button>
        <span className="tn-project-kind-icon">
          {isUnbound ? (
            <SparklesIcon size={16} />
          ) : isWorkspace ? (
            <WorkspaceIcon size={16} className="kind-workspace" />
          ) : (
            <FolderIcon size={16} className="kind-project" />
          )}
        </span>
        <div className="tn-project-title-wrap">
          <h1 className="tn-project-title">
            {name}
            {isUnbound ? (
              <span className="tn-kind-tag">纯对话</span>
            ) : isWorkspace ? (
              <span className="tn-kind-tag">工作空间</span>
            ) : (
              <span className="tn-kind-tag">项目</span>
            )}
          </h1>
          {!isUnbound && <p className="tn-project-path">{p.path}</p>}
        </div>
        <div className="tn-project-actions">
          {!isUnbound && p.onAddFolder && (
            <button type="button" className="tn-btn-subtle" onClick={p.onAddFolder}>
              <FolderIcon size={13} />
              <span>添加文件夹</span>
            </button>
          )}
          {!isUnbound && (
            <button type="button" className="tn-btn-subtle" onClick={p.onOpenInEditor}>
              <ExternalIcon size={13} />
              <span>在编辑器打开</span>
            </button>
          )}
          <button
            type="button"
            className="tn-btn-primary"
            onClick={() =>
              p.onNewSession(
                isUnbound
                  ? undefined
                  : (target ?? {
                      kind: isWorkspace ? 'workspace' : 'project',
                      name,
                      path: p.path,
                      primary: p.path,
                      updatedAt: Date.now(),
                    })
              )
            }
          >
            <PlusIcon size={14} />
            <span>新建会话</span>
          </button>
        </div>
      </header>

      <div className="tn-project-stats">
        <span className="tn-project-stat">
          <strong>{items.length}</strong> 会话
        </span>
        {stats.running > 0 && (
          <span className="tn-project-stat running">
            <strong>{stats.running}</strong> 运行中
          </span>
        )}
        {stats.approvals > 0 && (
          <span className="tn-project-stat approval">
            <strong>{stats.approvals}</strong> 待审核
          </span>
        )}
        {stats.unread > 0 && (
          <span className="tn-project-stat unread">
            <strong>{stats.unread}</strong> 未读
          </span>
        )}
      </div>

      <div className="tn-project-sessions">
        {items.length === 0 ? (
          <div className="tn-project-empty">
            <SparklesIcon size={20} />
            <p>还没有会话。新建一个开始协作。</p>
            <button
              type="button"
              className="tn-btn-primary"
              onClick={() =>
                p.onNewSession(
                  isUnbound
                    ? undefined
                    : (target ?? {
                        kind: isWorkspace ? 'workspace' : 'project',
                        name,
                        path: p.path,
                        primary: p.path,
                        updatedAt: Date.now(),
                      })
                )
              }
            >
              <PlusIcon size={14} />
              <span>新建会话</span>
            </button>
          </div>
        ) : (
          items.map((item) => (
            <div
              key={item.id}
              className={`tn-project-session${item.id === p.activeSessionId ? ' active' : ''}`}
            >
              <button
                type="button"
                className="tn-project-session-open"
                onClick={() =>
                  p.onSelectSession({
                    ...item,
                    targetPath: p.path,
                    targetName: name,
                  } as UnifiedSession)
                }
                title={item.title}
              >
                <span
                  className={`tn-status-dot${item.pendingApproval ? ' approval' : item.busy ? ' running' : item.unread ? ' unread' : ''}`}
                  aria-hidden="true"
                />
                <span className="tn-truncate">
                  {item.title === 'New Chat' ? '新对话' : item.title}
                </span>
                {item.pinned && <span className="tn-pin-mark">★</span>}
                <span className="tn-project-session-time">
                  {formatRelativeTime(item.createdAt)}
                </span>
              </button>
              <div className="tn-session-actions">
                <button
                  type="button"
                  className="tn-icon-ghost"
                  title="置顶"
                  onClick={() => p.onPinSession(item.id)}
                >
                  ★
                </button>
                <button
                  type="button"
                  className="tn-icon-ghost"
                  title="删除"
                  onClick={() => p.onDeleteSession(item.id)}
                >
                  <TrashIcon size={12} />
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
