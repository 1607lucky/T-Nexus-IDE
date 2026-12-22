import React, { useCallback, useEffect, useState } from 'react';
import { WorkspaceRootInfo, WorkspaceTarget, workspaceRoots } from './api';
import {
  ChevronDownIcon,
  ChevronRightIcon,
  CloseIcon,
  EditIcon,
  FolderIcon,
  PinIcon,
  PlusIcon,
  SparklesIcon,
  TrashIcon,
  WorkspaceIcon,
} from './Icons';
import { SessionGroup, UnifiedSession } from './sidebarGroups';

interface GroupBlockProps {
  group: SessionGroup;
  collapsed: boolean;
  activeTargetPath: string;
  activeSessionId: string;
  onToggle: () => void;
  onQuickNewSession: (target: WorkspaceTarget) => void;
  onRemoveTarget: (target: WorkspaceTarget) => void;
  onSelectSession: (item: UnifiedSession) => void;
  onPinSession: (id: string) => void;
  onRenameSession: (id: string, title: string) => void;
  onDeleteSession: (id: string) => void;
}

/** One sidebar group: a workspace expands to its contained projects;
 *  a plain project / unbound chats expand straight to their sessions. */
export const GroupBlock: React.FC<GroupBlockProps> = (g) => {
  const isWorkspace = Boolean(g.group.path) && g.group.kind === 'workspace';
  const [roots, setRoots] = useState<WorkspaceRootInfo[] | null>(null);
  const [openProjects, setOpenProjects] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (!isWorkspace || g.collapsed || roots !== null) {
      return;
    }
    let alive = true;
    void workspaceRoots(g.group.path)
      .then((list) => {
        if (alive) {
          setRoots(list);
        }
      })
      .catch(() => {
        if (alive) {
          setRoots([]);
        }
      });
    return () => {
      alive = false;
    };
  }, [isWorkspace, g.collapsed, g.group.path, roots]);

  const toggleProject = useCallback((key: string) => {
    setOpenProjects((prev) => ({ ...prev, [key]: !isNowOpen(prev, key) }));
  }, []);

  // Workspace-level sessions (bound to the .code-workspace itself).
  const wsSessions = isWorkspace
    ? g.group.items.filter((item) => item.targetPath === g.group.path)
    : [];
  // Project sessions by root path; unmatched stay under 工作空间会话.
  const byProject = new Map<string, UnifiedSession[]>();
  if (isWorkspace) {
    for (const item of g.group.items) {
      if (item.targetPath === g.group.path) {
        continue;
      }
      const rootKey =
        roots?.find((r) => item.targetPath === r.path)?.path ??
        roots?.find((r) => item.targetPath.startsWith(r.path))?.path ??
        '';
      const list = byProject.get(rootKey) ?? [];
      list.push(item);
      byProject.set(rootKey, list);
    }
  }

  const head = (
    <div
      className={`tn-group-head${g.group.path === g.activeTargetPath ? ' active' : ''}${
        g.collapsed ? ' collapsed' : ''
      }`}
      title={g.group.path || '未绑定项目'}
    >
      <button
        type="button"
        className="tn-group-chevron-btn"
        aria-expanded={!g.collapsed}
        aria-label={g.collapsed ? '展开' : '收起'}
        onClick={g.onToggle}
      >
        <span className="tn-group-chevron" aria-hidden="true">
          {g.collapsed ? <ChevronRightIcon size={12} /> : <ChevronDownIcon size={12} />}
        </span>
      </button>
      <span className="tn-group-title">
        {!g.group.path ? (
          <span className="tn-kind-unbound" title="未绑定项目">
            ○
          </span>
        ) : isWorkspace ? (
          <WorkspaceIcon size={13} className="tn-kind-icon kind-workspace" />
        ) : (
          <FolderIcon size={13} className="tn-kind-icon kind-project" />
        )}
        <span className="tn-truncate">{g.group.name}</span>
        {isWorkspace && <span className="tn-kind-tag">工作空间</span>}
      </span>
      {g.collapsed && g.group.items.length > 0 && (
        <span className="tn-group-count">{g.group.items.length}</span>
      )}
      {g.group.path && (
        <div className="tn-group-tools">
          <button
            type="button"
            className="tn-icon-ghost tn-group-add"
            title={`快速新建「${g.group.name}」${isWorkspace ? '工作空间' : '项目'}会话`}
            onClick={() => {
              const target: WorkspaceTarget = g.group.target ?? {
                kind: g.group.kind,
                name: g.group.name,
                path: g.group.path,
                primary: g.group.path,
                updatedAt: Date.now(),
              };
              g.onQuickNewSession(target);
            }}
          >
            <PlusIcon size={13} />
          </button>
          {g.group.target && (
            <button
              type="button"
              className="tn-icon-ghost tn-group-add"
              title={`从列表移除「${g.group.name}」（不删本地项目文件）`}
              onClick={() => g.group.target && g.onRemoveTarget(g.group.target)}
            >
              <CloseIcon size={12} />
            </button>
          )}
        </div>
      )}
    </div>
  );

  if (g.collapsed) {
    return <div className="tn-group">{head}</div>;
  }

  if (!isWorkspace) {
    return (
      <div className="tn-group">
        {head}
        <div className="tn-group-items">
          {g.group.items.map((item) => (
            <SessionRow
              key={item.id}
              item={item}
              active={item.id === g.activeSessionId}
              onSelect={() => g.onSelectSession(item)}
              onPin={() => g.onPinSession(item.id)}
              onRename={(nextTitle) => g.onRenameSession(item.id, nextTitle)}
              onDelete={() => g.onDeleteSession(item.id)}
            />
          ))}
        </div>
      </div>
    );
  }

  // Workspace expanded: 醒目地列出包含的项目，每个项目可展开看会话。
  return (
    <div className="tn-group">
      {head}
      <div className="tn-workspace-breakdown">
        {(roots ?? []).map((root) => {
          const projectSessions = byProject.get(root.path) ?? [];
          const open = isNowOpen(openProjects, root.path);
          const quickTarget: WorkspaceTarget =
            g.group.target?.kind === 'workspace'
              ? {
                  kind: 'project',
                  name: root.name,
                  path: root.path,
                  primary: root.path,
                  updatedAt: Date.now(),
                }
              : (g.group.target as WorkspaceTarget);
          return (
            <div key={root.path} className="tn-ws-project">
              <div
                className={`tn-ws-project-head${open ? ' open' : ''}${
                  root.path === g.activeTargetPath ? ' active' : ''
                }`}
                title={root.path}
              >
                <button
                  type="button"
                  className="tn-group-chevron-btn tn-ws-project-chevron"
                  aria-expanded={open}
                  aria-label={open ? '收起项目会话' : '展开项目会话'}
                  onClick={() => toggleProject(root.path)}
                >
                  <span className="tn-group-chevron" aria-hidden="true">
                    {open ? <ChevronDownIcon size={11} /> : <ChevronRightIcon size={11} />}
                  </span>
                </button>
                <span className="tn-ws-project-name">
                  <FolderIcon size={12} className="tn-kind-icon kind-project" />
                  <span className="tn-truncate">{root.name}</span>
                  <span className="tn-ws-project-count">{projectSessions.length}</span>
                </span>
                <button
                  type="button"
                  className="tn-icon-ghost tn-group-add"
                  title={`在「${root.name}」中新建会话`}
                  onClick={() => g.onQuickNewSession(quickTarget)}
                >
                  <PlusIcon size={12} />
                </button>
              </div>
              {open && (
                <div className="tn-ws-project-sessions">
                  {projectSessions.length === 0 ? (
                    <div className="tn-ws-project-empty">暂无会话</div>
                  ) : (
                    projectSessions.map((item) => (
                      <SessionRow
                        key={item.id}
                        item={item}
                        active={item.id === g.activeSessionId}
                        onSelect={() => g.onSelectSession(item)}
                        onPin={() => g.onPinSession(item.id)}
                        onRename={(nextTitle) => g.onRenameSession(item.id, nextTitle)}
                        onDelete={() => g.onDeleteSession(item.id)}
                      />
                    ))
                  )}
                </div>
              )}
            </div>
          );
        })}
        {roots === null && <div className="tn-ws-project-empty">正在读取项目…</div>}
        {wsSessions.length > 0 || byProject.get('')?.length ? (
          <div className="tn-ws-project">
            <div className="tn-ws-project-head static">
              <span className="tn-ws-project-name">
                <SparklesIcon size={12} />
                <span className="tn-truncate">工作空间级会话</span>
                <span className="tn-ws-project-count">
                  {wsSessions.length + (byProject.get('')?.length ?? 0)}
                </span>
              </span>
            </div>
            <div className="tn-ws-project-sessions">
              {[...wsSessions, ...(byProject.get('') ?? [])].map((item) => (
                <SessionRow
                  key={item.id}
                  item={item}
                  active={item.id === g.activeSessionId}
                  onSelect={() => g.onSelectSession(item)}
                  onPin={() => g.onPinSession(item.id)}
                  onRename={(nextTitle) => g.onRenameSession(item.id, nextTitle)}
                  onDelete={() => g.onDeleteSession(item.id)}
                />
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
};

function isNowOpen(state: Record<string, boolean>, key: string): boolean {
  return state[key] === true;
}

export const SessionRow: React.FC<{
  item: UnifiedSession;
  active: boolean;
  onSelect: () => void;
  onPin: () => void;
  onRename: (nextTitle: string) => void;
  onDelete: () => void;
}> = ({ item, active, onSelect, onPin, onRename, onDelete }) => {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');

  const commit = () => {
    const trimmed = draft.trim();
    setEditing(false);
    if (trimmed && trimmed !== item.title) {
      onRename(trimmed);
    }
  };

  if (editing) {
    return (
      <div className={`tn-session-row${active ? ' active' : ''}`}>
        <input
          className="tn-session-rename-input"
          autoFocus
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) {
              return;
            }
            if (e.key === 'Enter') {
              e.preventDefault();
              commit();
            } else if (e.key === 'Escape') {
              setEditing(false);
            }
          }}
        />
      </div>
    );
  }

  return (
    <div className={`tn-session-row${active ? ' active' : ''}`}>
      <button
        type="button"
        className="tn-session-btn"
        onClick={onSelect}
        onDoubleClick={() => {
          setDraft(item.title === 'New Chat' ? '' : item.title);
          setEditing(true);
        }}
        title={item.title}
      >
        {item.pendingApproval && <span className="tn-dot-approval" aria-label="待审核" />}
        {!item.pendingApproval && item.busy && (
          <span className="tn-dot-running" aria-label="运行中" />
        )}
        {!item.pendingApproval && !item.busy && item.unread && (
          <span className="tn-dot-unread" aria-label="未读" />
        )}
        {item.pinned && <PinIcon size={11} className="tn-pin-mark" />}
        <span className="tn-truncate">{item.title === 'New Chat' ? '新对话' : item.title}</span>
        {item.pendingApproval && <span className="tn-approval-tag">待审核</span>}
      </button>
      <div className="tn-session-actions">
        <button type="button" className="tn-icon-ghost" title="置顶" onClick={onPin}>
          <PinIcon size={12} />
        </button>
        <button
          type="button"
          className="tn-icon-ghost"
          title="重命名"
          onClick={() => {
            setDraft(item.title === 'New Chat' ? '' : item.title);
            setEditing(true);
          }}
        >
          <EditIcon size={12} />
        </button>
        <button type="button" className="tn-icon-ghost" title="删除" onClick={onDelete}>
          <TrashIcon size={12} />
        </button>
      </div>
    </div>
  );
};
