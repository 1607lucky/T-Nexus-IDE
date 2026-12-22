import React, { useEffect, useRef, useState } from 'react';
import { WorkspaceState, WorkspaceTarget } from './api';
import {
  CheckIcon,
  ChevronDownIcon,
  CloseIcon,
  FolderIcon,
  PlusIcon,
  SparklesIcon,
  WorkspaceIcon,
} from './Icons';

interface SwitcherItem {
  target: WorkspaceTarget;
  sessionCount: number;
  hasBusy: boolean;
}

interface SidebarTargetSwitcherProps {
  workspace: WorkspaceState | null;
  items: SwitcherItem[];
  unboundCount: number;
  onSelectTarget: (target: WorkspaceTarget) => void;
  onSelectUnbound: () => void;
  onRemoveTarget: (target: WorkspaceTarget) => void;
  onOpenNewModal: () => void;
}

export const SidebarTargetSwitcher: React.FC<SidebarTargetSwitcherProps> = ({
  workspace,
  items,
  unboundCount,
  onSelectTarget,
  onSelectUnbound,
  onRemoveTarget,
  onOpenNewModal,
}) => {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  const activePath = workspace?.workspace_file ?? workspace?.primary ?? '';
  const isWorkspace = Boolean(workspace?.workspace_file) || (workspace?.roots?.length ?? 0) > 1;
  const activeName = activePath ? shortName(activePath) : '纯对话';

  useEffect(() => {
    if (!open) {
      return;
    }
    const onDown = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
      }
    };
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const workspaces = items.filter((i) => i.target.kind === 'workspace');
  const projects = items.filter((i) => i.target.kind !== 'workspace');

  const renderRow = (entry: SwitcherItem) => {
    const selected = entry.target.path === activePath;
    const isWs = entry.target.kind === 'workspace';
    return (
      <div
        key={entry.target.path}
        className={`tn-switcher-item${selected ? ' active' : ''}`}
        title={entry.target.path}
      >
        <button
          type="button"
          className="tn-switcher-item-btn"
          onClick={() => {
            setOpen(false);
            onSelectTarget(entry.target);
          }}
        >
          {isWs ? (
            <WorkspaceIcon size={13} className="tn-kind-icon kind-workspace" />
          ) : (
            <FolderIcon size={13} className="tn-kind-icon kind-project" />
          )}
          <span className="tn-truncate">{entry.target.name}</span>
          {entry.hasBusy && <span className="tn-dot-running" />}
          {entry.sessionCount > 0 && (
            <span className="tn-switcher-count">{entry.sessionCount}</span>
          )}
          {selected && <CheckIcon size={13} className="tn-switcher-check" />}
        </button>
        <button
          type="button"
          className="tn-icon-ghost tn-switcher-remove"
          title={`从列表移除「${entry.target.name}」`}
          onClick={(e) => {
            e.stopPropagation();
            onRemoveTarget(entry.target);
          }}
        >
          <CloseIcon size={11} />
        </button>
      </div>
    );
  };

  return (
    <div className="tn-target-switcher" ref={rootRef}>
      <button
        type="button"
        className={`tn-switcher-btn${open ? ' open' : ''}`}
        aria-expanded={open}
        aria-haspopup="menu"
        title={activePath || '当前为纯对话模式（点击切换项目或工作空间）'}
        onClick={() => setOpen((v) => !v)}
      >
        {!activePath ? (
          <SparklesIcon size={14} className="tn-kind-icon kind-unbound" />
        ) : isWorkspace ? (
          <WorkspaceIcon size={14} className="tn-kind-icon kind-workspace" />
        ) : (
          <FolderIcon size={14} className="tn-kind-icon kind-project" />
        )}
        <span className="tn-switcher-label tn-truncate">{activeName}</span>
        <ChevronDownIcon size={13} className="tn-switcher-caret" />
      </button>

      {open && (
        <div className="tn-switcher-menu" role="menu" aria-label="切换项目或工作空间">
          {workspaces.length > 0 && (
            <div className="tn-switcher-group">
              <div className="tn-switcher-section-label">工作空间</div>
              {workspaces.map(renderRow)}
            </div>
          )}

          {projects.length > 0 && (
            <div className="tn-switcher-group">
              <div className="tn-switcher-section-label">项目</div>
              {projects.map(renderRow)}
            </div>
          )}

          <div className="tn-switcher-group">
            <div className={`tn-switcher-item${!activePath ? ' active' : ''}`}>
              <button
                type="button"
                className="tn-switcher-item-btn"
                onClick={() => {
                  setOpen(false);
                  onSelectUnbound();
                }}
              >
                <SparklesIcon size={13} className="tn-kind-icon kind-unbound" />
                <span className="tn-truncate">纯对话（未绑定）</span>
                {unboundCount > 0 && <span className="tn-switcher-count">{unboundCount}</span>}
                {!activePath && <CheckIcon size={13} className="tn-switcher-check" />}
              </button>
            </div>
          </div>

          <div className="tn-switcher-divider" />
          <button
            type="button"
            className="tn-switcher-footer-btn"
            onClick={() => {
              setOpen(false);
              onOpenNewModal();
            }}
          >
            <PlusIcon size={13} />
            <span>打开或新建项目 / 工作空间…</span>
          </button>
        </div>
      )}
    </div>
  );
};

function shortName(path: string): string {
  const base = path.split('/').filter(Boolean).pop() ?? path;
  return base.replace(/\.code-workspace$/i, '');
}
