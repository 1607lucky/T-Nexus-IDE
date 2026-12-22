import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { OpenChatTab, SavedSessionSummary } from '@chat/types';
import { WorkspaceTarget } from './api';
import { GroupBlock } from './SidebarGroup';
import { buildGroups, isGroupCollapsed, SessionFilter, UnifiedSession } from './sidebarGroups';
export type { UnifiedSession } from './sidebarGroups';
import {
  MoonIcon,
  PanelLeftIcon,
  PlusIcon,
  SearchIcon,
  SettingsIcon,
  SparklesIcon,
  SunIcon,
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
              <GroupBlock
                key={group.key}
                group={group}
                collapsed={collapsed}
                activeTargetPath={p.activeTargetPath}
                activeSessionId={p.activeSessionId}
                onToggle={() => toggleGroup(group.key)}
                onQuickNewSession={p.onQuickNewSession}
                onRemoveTarget={p.onRemoveTarget}
                onSelectSession={p.onSelectSession}
                onPinSession={p.onPinSession}
                onRenameSession={p.onRenameSession}
                onDeleteSession={p.onDeleteSession}
              />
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
