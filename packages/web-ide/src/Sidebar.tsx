import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { OpenChatTab, SavedSessionSummary } from '@chat/types';
import { WorkspaceTarget } from './api';
import { buildGroups, isGroupCollapsed, SessionFilter, UnifiedSession } from './sidebarGroups';
export type { UnifiedSession } from './sidebarGroups';
import {
  ChevronDownIcon,
  ChevronRightIcon,
  CloseIcon,
  EditIcon,
  FolderIcon,
  MoonIcon,
  PanelLeftIcon,
  PinIcon,
  PlusIcon,
  SearchIcon,
  SettingsIcon,
  SparklesIcon,
  SunIcon,
  TrashIcon,
  WorkspaceIcon,
} from './Icons';

const GROUP_COLLAPSED_KEY = 'tnexus-sidebar-group-collapsed';

function readCollapsedOverrides(): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(GROUP_COLLAPSED_KEY);
    return raw ? (JSON.parse(raw) as Record<string, boolean>) : {};
  } catch {
    return {};
  }
}

function isNowCollapsed(overrides: Record<string, boolean>, key: string): boolean {
  return overrides[key] === true;
}

interface SidebarProps {
  collapsed: boolean;
  targets: WorkspaceTarget[];
  tabs: OpenChatTab[];
  sessions: SavedSessionSummary[];
  activeSessionId: string;
  activeTargetPath: string;
  resolvedTheme: 'dark' | 'light';
  onToggleCollapse: () => void;
  /** Opens the dedicated project/workspace/unbound page for a group key. */
  onOpenProject: (path: string) => void;
  onNewSession: (presetTarget?: WorkspaceTarget) => void;
  onQuickNewSession: (target: WorkspaceTarget) => void;
  onRemoveTarget: (target: WorkspaceTarget) => void;
  onSelectSession: (item: UnifiedSession) => void;
  onDeleteSession: (id: string) => void;
  onRenameSession: (id: string, title: string) => void;
  onPinSession: (id: string) => void;
  onOpenSettings: () => void;
  onToggleTheme: () => void;
}

export const Sidebar: React.FC<SidebarProps> = (p) => {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<SessionFilter>('all');
  const [collapsedOverrides, setCollapsedOverrides] =
    useState<Record<string, boolean>>(readCollapsedOverrides);

  useEffect(() => {
    try {
      localStorage.setItem(GROUP_COLLAPSED_KEY, JSON.stringify(collapsedOverrides));
    } catch {
      // ignore storage quota errors
    }
  }, [collapsedOverrides]);

  const toggleGroup = useCallback((key: string) => {
    setCollapsedOverrides((prev) => ({ ...prev, [key]: !isNowCollapsed(prev, key) }));
  }, []);

  const now = useMemo(() => Date.now(), []);
  const groups = useMemo(
    () => buildGroups(p.targets, p.tabs, p.sessions, query, filter),
    [p.targets, p.tabs, p.sessions, query, filter]
  );

  if (p.collapsed) {
    return null;
  }

  return (
    <aside className="tn-sidebar" aria-label="会话与项目导航">
      <div className="tn-sidebar-top">
        <div className="tn-brand">
          <span className="tn-brand-mark">
            <SparklesIcon size={14} />
          </span>
          <span className="tn-brand-name">T-Nexus AI</span>
        </div>
        <button
          type="button"
          className="tn-icon-ghost"
          title="收起侧栏"
          onClick={p.onToggleCollapse}
        >
          <PanelLeftIcon size={15} />
        </button>
      </div>

      <div className="tn-sidebar-cta">
        <button
          type="button"
          className="tn-btn-primary tn-btn-block"
          onClick={() => p.onNewSession()}
        >
          <PlusIcon size={14} />
          <span>新建会话</span>
        </button>
        <div className="tn-search-box">
          <SearchIcon size={13} className="tn-search-icon" />
          <input
            value={query}
            placeholder="搜索会话或项目..."
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      </div>

      <div className="tn-sidebar-filters" role="tablist" aria-label="会话筛选">
        {(
          [
            ['all', '全部'],
            ['busy', '运行中'],
            ['approval', '待审核'],
            ['pinned', '置顶'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            className={`tn-filter-pill${filter === key ? ' active' : ''}`}
            onClick={() => setFilter(key)}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="tn-sidebar-scroll">
        {groups.length === 0 ? (
          <div className="tn-sidebar-empty">暂无项目或会话，点击上方「新建会话」开始。</div>
        ) : (
          groups.map((group) => {
            const collapsed = isGroupCollapsed(group, collapsedOverrides, now);
            return (
              <div key={group.key} className="tn-group">
                <div
                  className={`tn-group-head${group.path === p.activeTargetPath ? ' active' : ''}${
                    collapsed ? ' collapsed' : ''
                  }`}
                  title={group.path || '未绑定项目'}
                >
                  <button
                    type="button"
                    className="tn-group-chevron-btn"
                    aria-expanded={!collapsed}
                    aria-label={collapsed ? '展开会话列表' : '收起会话列表'}
                    onClick={() => toggleGroup(group.key)}
                  >
                    <span className="tn-group-chevron" aria-hidden="true">
                      {collapsed ? <ChevronRightIcon size={12} /> : <ChevronDownIcon size={12} />}
                    </span>
                  </button>
                  <button
                    type="button"
                    className="tn-group-toggle"
                    title={`打开「${group.name}」页面`}
                    onClick={() => p.onOpenProject(group.path || '__unbound__')}
                  >
                    <span className="tn-group-title">
                      {!group.path ? (
                        <span className="tn-kind-unbound" title="未绑定项目">
                          ○
                        </span>
                      ) : group.kind === 'workspace' ? (
                        <WorkspaceIcon size={13} className="tn-kind-icon kind-workspace" />
                      ) : (
                        <FolderIcon size={13} className="tn-kind-icon kind-project" />
                      )}
                      <span className="tn-truncate">{group.name}</span>
                      {group.path && group.kind === 'workspace' && (
                        <span className="tn-kind-tag">工作空间</span>
                      )}
                    </span>
                  </button>
                  {collapsed && group.items.length > 0 && (
                    <span className="tn-group-count">{group.items.length}</span>
                  )}
                  {group.path && (
                    <div className="tn-group-tools">
                      <button
                        type="button"
                        className="tn-icon-ghost tn-group-add"
                        title={`快速新建「${group.name}」${group.kind === 'workspace' ? '工作空间' : '项目'}会话`}
                        onClick={() => {
                          const target: WorkspaceTarget = group.target ?? {
                            kind: group.kind,
                            name: group.name,
                            path: group.path,
                            primary: group.path,
                            updatedAt: Date.now(),
                          };
                          p.onQuickNewSession(target);
                        }}
                      >
                        <PlusIcon size={13} />
                      </button>
                      {group.target && (
                        <button
                          type="button"
                          className="tn-icon-ghost tn-group-add"
                          title={`从列表移除「${group.name}」（不删本地项目文件）`}
                          onClick={() => group.target && p.onRemoveTarget(group.target)}
                        >
                          <CloseIcon size={12} />
                        </button>
                      )}
                    </div>
                  )}
                </div>
                {!collapsed && (
                  <div className="tn-group-items">
                    {group.items.map((item) => (
                      <SessionRow
                        key={item.id}
                        item={item}
                        active={item.id === p.activeSessionId}
                        onSelect={() => p.onSelectSession(item)}
                        onPin={() => p.onPinSession(item.id)}
                        onRename={(nextTitle) => p.onRenameSession(item.id, nextTitle)}
                        onDelete={() => p.onDeleteSession(item.id)}
                      />
                    ))}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      <div className="tn-sidebar-footer">
        <button type="button" className="tn-footer-settings" onClick={p.onOpenSettings}>
          <SettingsIcon size={15} />
          <span>设置</span>
        </button>
        <button
          type="button"
          className="tn-footer-theme"
          title={p.resolvedTheme === 'dark' ? '切换浅色主题' : '切换深色主题'}
          aria-label={p.resolvedTheme === 'dark' ? '切换浅色主题' : '切换深色主题'}
          onClick={p.onToggleTheme}
        >
          {p.resolvedTheme === 'dark' ? <SunIcon size={15} /> : <MoonIcon size={15} />}
        </button>
      </div>
    </aside>
  );
};

const SessionRow: React.FC<{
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
