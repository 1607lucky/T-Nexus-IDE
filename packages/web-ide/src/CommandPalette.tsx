import React, { useEffect, useMemo, useState } from 'react';
import type { SavedSessionSummary } from '@chat/types';
import { WorkspaceTarget } from './api';
import { SearchIcon } from './Icons';

export interface PaletteEntry {
  id: string;
  group: string;
  label: string;
  hint?: string;
  run: () => void;
}

interface CommandPaletteProps {
  open: boolean;
  targets: WorkspaceTarget[];
  sessions: SavedSessionSummary[];
  onClose: () => void;
  onNewSession: () => void;
  onOpenSettings: () => void;
  onOpenEditor: () => void;
  onToggleTheme: () => void;
  onToggleInspector: () => void;
  onSwitchTarget: (target: WorkspaceTarget) => void;
  onSelectSession: (sessionId: string) => void;
}

export const CommandPalette: React.FC<CommandPaletteProps> = (p) => {
  const [query, setQuery] = useState('');
  const [activeIdx, setActiveIdx] = useState(0);

  useEffect(() => {
    if (!p.open) {
      return;
    }
    setQuery('');
    setActiveIdx(0);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        p.onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [p.open, p.onClose]);

  const entries = useMemo<PaletteEntry[]>(() => {
    const actions: PaletteEntry[] = [
      { id: 'act-new', group: '快捷操作', label: '新建会话', run: p.onNewSession },
      { id: 'act-set', group: '快捷操作', label: '打开设置中心', run: p.onOpenSettings },
      { id: 'act-ed', group: '快捷操作', label: '在本地编辑器中打开当前项目', run: p.onOpenEditor },
      { id: 'act-th', group: '快捷操作', label: '切换深色 / 浅色主题', run: p.onToggleTheme },
      { id: 'act-in', group: '快捷操作', label: '展开 / 收起右侧检查器', run: p.onToggleInspector },
    ];
    const targetEntries: PaletteEntry[] = p.targets.map((t) => ({
      id: `tgt-${t.path}`,
      group: t.kind === 'workspace' ? '工作空间' : '项目',
      label: t.name,
      hint: t.path,
      run: () => p.onSwitchTarget(t),
    }));
    const sessionEntries: PaletteEntry[] = p.sessions.slice(0, 20).map((s) => ({
      id: `ses-${s.id}`,
      group: '历史会话',
      label: s.title,
      hint: s.target?.name || s.mode,
      run: () => p.onSelectSession(s.id),
    }));
    const all = [...actions, ...targetEntries, ...sessionEntries];
    const needle = query.trim().toLowerCase();
    if (!needle) {
      return all.slice(0, 18);
    }
    return all
      .filter(
        (item) =>
          item.label.toLowerCase().includes(needle) ||
          (item.hint ?? '').toLowerCase().includes(needle) ||
          item.group.toLowerCase().includes(needle)
      )
      .slice(0, 18);
  }, [p, query]);

  if (!p.open) {
    return null;
  }

  const execute = (item: PaletteEntry | undefined) => {
    if (!item) {
      return;
    }
    p.onClose();
    item.run();
  };

  return (
    <div className="tn-modal-backdrop" role="dialog" aria-label="快速命令面板" onClick={p.onClose}>
      <div className="tn-palette" onClick={(e) => e.stopPropagation()}>
        <div className="tn-palette-input-wrap">
          <SearchIcon size={15} className="tn-search-icon" />
          <input
            autoFocus
            value={query}
            placeholder="搜索命令、项目、工作空间或历史会话..."
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIdx(0);
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) {
                return;
              }
              if (e.key === 'Escape') {
                p.onClose();
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActiveIdx((i) => (entries.length > 0 ? Math.min(entries.length - 1, i + 1) : 0));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActiveIdx((i) => Math.max(0, i - 1));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                execute(entries[activeIdx]);
              }
            }}
          />
        </div>
        <div className="tn-palette-list">
          {entries.length === 0 ? (
            <div className="tn-palette-empty">没有匹配的结果</div>
          ) : (
            entries.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                className={`tn-palette-item${idx === activeIdx ? ' active' : ''}`}
                onMouseEnter={() => setActiveIdx(idx)}
                onClick={() => execute(item)}
              >
                <span className="tn-palette-group">{item.group}</span>
                <span className="tn-palette-label">{item.label}</span>
                {item.hint && <span className="tn-palette-hint">{item.hint}</span>}
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
