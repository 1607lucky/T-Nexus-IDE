import React, { useMemo, useState } from 'react';
import type { OpenChatTab, SavedSessionSummary } from '@chat/types';
import { WorkspaceState, WorkspaceTarget } from './api';
import {
  BugIcon,
  CloseIcon,
  MoonIcon,
  PanelLeftIcon,
  PlusIcon,
  SearchIcon,
  SettingsIcon,
  SunIcon,
} from './Icons';
import { SessionRow } from './SessionRow';
import { buildGroups, SessionFilter, UnifiedSession } from './sidebarGroups';
import { SidebarTargetSwitcher } from './SidebarTargetSwitcher';
export type { UnifiedSession } from './sidebarGroups';

interface SidebarProps {
  collapsed: boolean;
  workspace: WorkspaceState | null;
  targets: WorkspaceTarget[];
  tabs: OpenChatTab[];
  sessions: SavedSessionSummary[];
  activeSessionId: string;
  resolvedTheme: 'dark' | 'light';
  onToggleCollapse: () => void;
  onNewSession: (presetTarget?: WorkspaceTarget) => void;
  onQuickNewSession: (target: WorkspaceTarget) => void;
  onStartUnbound: () => void;
  onRemoveTarget: (target: WorkspaceTarget) => void;
  onSelectSession: (item: UnifiedSession) => void;
  onDeleteSession: (id: string) => void;
  onRenameSession: (id: string, title: string) => void;
  onPinSession: (id: string) => void;
  onOpenSettings: () => void;
  onOpenFeedback: () => void;
  onToggleTheme: () => void;
}

export const Sidebar: React.FC<SidebarProps> = (p) => {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<SessionFilter>('all');

  const activePath = p.workspace?.workspace_file ?? p.workspace?.primary ?? '';
  const roots = useMemo(() => p.workspace?.roots ?? [], [p.workspace?.roots]);
  const isWorkspace = Boolean(p.workspace?.workspace_file) || roots.length > 1;

  const allGroups = useMemo(
    () => buildGroups(p.targets, p.tabs, p.sessions, '', 'all'),
    [p.targets, p.tabs, p.sessions]
  );

  const allSessions = useMemo(() => allGroups.flatMap((g) => g.items), [allGroups]);

  const switcherItems = useMemo(() => {
    const byPath = new Map(allGroups.map((g) => [g.path, g]));
    return p.targets.map((target) => {
      const g = byPath.get(target.path);
      const realItems = (g?.items ?? []).filter((s) => !s.isEmptyDraft);
      return {
        target,
        sessionCount: realItems.length,
        hasBusy: Boolean(realItems.some((s) => s.busy)),
      };
    });
  }, [p.targets, allGroups]);

  const unboundSessions = useMemo(
    () =>
      allSessions.filter((s) => !s.targetPath && (!s.isEmptyDraft || s.id === p.activeSessionId)),
    [allSessions, p.activeSessionId]
  );

  const scopedSessions = useMemo(() => {
    if (!activePath) {
      return unboundSessions;
    }
    const list = allSessions.filter(
      (s) => s.targetPath === activePath && (!s.isEmptyDraft || s.id === p.activeSessionId)
    );
    return [...list].sort(
      (a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || b.createdAt - a.createdAt
    );
  }, [activePath, allSessions, unboundSessions, p.activeSessionId]);

  const counts = useMemo(
    () => ({
      busy: scopedSessions.filter((s) => s.busy).length,
      approval: scopedSessions.filter((s) => s.pendingApproval).length,
      pinned: scopedSessions.filter((s) => s.pinned).length,
    }),
    [scopedSessions]
  );

  const visibleSessions = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return scopedSessions.filter((item) => {
      if (filter === 'busy' && !item.busy) {
        return false;
      }
      if (filter === 'approval' && !item.pendingApproval) {
        return false;
      }
      if (filter === 'pinned' && !item.pinned) {
        return false;
      }
      if (
        needle &&
        !item.title.toLowerCase().includes(needle) &&
        !item.targetName.toLowerCase().includes(needle)
      ) {
        return false;
      }
      return true;
    });
  }, [scopedSessions, filter, query]);

  if (p.collapsed) {
    return null;
  }

  const showFilters = counts.busy + counts.approval + counts.pinned > 0 || filter !== 'all';

  const handleSelectTarget = (target: WorkspaceTarget) => {
    const existing = allSessions.filter((s) => s.targetPath === target.path && !s.isEmptyDraft);
    if (existing.length > 0) {
      p.onSelectSession(existing[0]);
    } else {
      p.onQuickNewSession(target);
    }
  };

  const handleSelectUnbound = () => {
    const existing = unboundSessions.filter((s) => !s.isEmptyDraft);
    if (existing.length > 0) {
      p.onSelectSession(existing[0]);
    } else {
      p.onStartUnbound();
    }
  };

  const handleQuickNewHere = () => {
    if (!activePath) {
      p.onStartUnbound();
      return;
    }
    const currentTarget: WorkspaceTarget = p.targets.find((t) => t.path === activePath) ?? {
      kind: isWorkspace ? 'workspace' : 'project',
      name: shortName(activePath),
      path: activePath,
      primary: p.workspace?.primary ?? activePath,
      updatedAt: Date.now(),
    };
    p.onQuickNewSession(currentTarget);
  };

  return (
    <aside className="tn-sidebar" aria-label="会话与项目导航">
      <div className="tn-sidebar-top">
        <SidebarTargetSwitcher
          workspace={p.workspace}
          items={switcherItems}
          unboundCount={unboundSessions.length}
          onSelectTarget={handleSelectTarget}
          onSelectUnbound={handleSelectUnbound}
          onRemoveTarget={p.onRemoveTarget}
          onOpenNewModal={() => p.onNewSession()}
        />
        <div className="tn-sidebar-top-actions">
          <button
            type="button"
            className="tn-icon-ghost"
            title={activePath ? `在当前${isWorkspace ? '工作空间' : '项目'}新建会话` : '新建纯对话'}
            aria-label="新建会话"
            onClick={handleQuickNewHere}
          >
            <PlusIcon size={15} />
          </button>
          <button
            type="button"
            className="tn-icon-ghost"
            title="收起侧栏 (⌘B)"
            aria-label="收起侧栏"
            onClick={p.onToggleCollapse}
          >
            <PanelLeftIcon size={15} />
          </button>
        </div>
      </div>

      <div className="tn-sidebar-controls">
        <div className="tn-search-box">
          <SearchIcon size={13} className="tn-search-icon" />
          <input
            value={query}
            placeholder={
              !activePath ? '搜索纯对话…' : isWorkspace ? '搜索会话或子项目…' : '搜索当前项目会话…'
            }
            onChange={(e) => setQuery(e.target.value)}
          />
          {query && (
            <button
              type="button"
              className="tn-search-clear"
              aria-label="清除搜索"
              onClick={() => setQuery('')}
            >
              <CloseIcon size={11} />
            </button>
          )}
        </div>

        {showFilters && (
          <div className="tn-sidebar-filters" role="tablist" aria-label="会话筛选">
            {(
              [
                ['all', '全部', 0],
                ['busy', '运行中', counts.busy],
                ['approval', '待审核', counts.approval],
                ['pinned', '置顶', counts.pinned],
              ] as const
            ).map(([key, label, count]) => (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={filter === key}
                className={`tn-filter-pill${filter === key ? ' active' : ''}`}
                onClick={() => setFilter(key)}
              >
                <span>{label}</span>
                {count > 0 && <span className="tn-filter-count">{count}</span>}
              </button>
            ))}
          </div>
        )}
      </div>

      <div className="tn-sidebar-scroll">
        {visibleSessions.length === 0 ? (
          <div className="tn-sidebar-empty">
            <p>{query || filter !== 'all' ? '没有匹配的会话' : '当前暂无会话'}</p>
            {!query && filter === 'all' && (
              <button type="button" className="tn-btn-subtle" onClick={handleQuickNewHere}>
                <PlusIcon size={13} />
                <span>新建会话</span>
              </button>
            )}
          </div>
        ) : (
          <div className="tn-flat-sessions">
            {visibleSessions.map((item) => {
              const scopeTag =
                isWorkspace && item.targetPath && item.targetPath !== activePath
                  ? shortName(item.targetPath)
                  : undefined;
              return (
                <SessionRow
                  key={item.id}
                  item={item}
                  active={item.id === p.activeSessionId}
                  scopeTag={scopeTag}
                  onSelect={() => p.onSelectSession(item)}
                  onPin={() => p.onPinSession(item.id)}
                  onRename={(title) => p.onRenameSession(item.id, title)}
                  onDelete={() => p.onDeleteSession(item.id)}
                />
              );
            })}
          </div>
        )}
      </div>

      <div className="tn-sidebar-footer">
        <button type="button" className="tn-footer-settings" onClick={p.onOpenSettings}>
          <SettingsIcon size={14} />
          <span>设置</span>
        </button>
        <button
          type="button"
          className="tn-footer-theme"
          title="问题反馈与诊断导出"
          aria-label="问题反馈与诊断导出"
          onClick={p.onOpenFeedback}
        >
          <BugIcon size={14} />
        </button>
        <button
          type="button"
          className="tn-footer-theme"
          title={p.resolvedTheme === 'dark' ? '切换浅色主题' : '切换深色主题'}
          aria-label={p.resolvedTheme === 'dark' ? '切换浅色主题' : '切换深色主题'}
          onClick={p.onToggleTheme}
        >
          {p.resolvedTheme === 'dark' ? <SunIcon size={14} /> : <MoonIcon size={14} />}
        </button>
      </div>
    </aside>
  );
};

function shortName(path: string): string {
  const base = path.split('/').filter(Boolean).pop() ?? path;
  return base.replace(/\.code-workspace$/i, '');
}
