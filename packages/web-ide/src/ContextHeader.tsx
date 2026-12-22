import React, { useState } from 'react';
import { WorkspaceState } from './api';
import {
  BugIcon,
  CommandIcon,
  DownloadIcon,
  ExternalIcon,
  FolderIcon,
  PanelLeftIcon,
  PanelRightIcon,
  WorkspaceIcon,
} from './Icons';
import { RunningTasksPill } from './RunningTasksPill';

interface ContextHeaderProps {
  title: string;
  workspace: WorkspaceState | null;
  editorName: string;
  sidebarCollapsed: boolean;
  inspectorOpen: boolean;
  changeCount: number;
  canExport: boolean;
  hasError?: boolean;
  onExpandSidebar: () => void;
  onRenameTitle: (nextTitle: string) => void;
  onSwitchTarget: () => void;
  onOpenInEditor: () => void;
  onExport: () => void;
  onExportDiagnostics: () => void;
  onOpenPalette: () => void;
  onToggleInspector: () => void;
  runningSessions?: { id: string; title: string }[];
  onSelectSession?: (id: string) => void;
}

export const ContextHeader: React.FC<ContextHeaderProps> = (p) => {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const isWs = Boolean(p.workspace?.workspace_file);
  const fullPath = p.workspace?.workspace_file ?? p.workspace?.primary ?? '';
  const targetName = shortName(fullPath);
  const displayTitle = p.title === 'New Chat' ? '新对话' : p.title;
  const editorLabel =
    p.editorName === 'code' ? 'VS Code' : p.editorName === 'open' ? '本地打开' : 'Cursor';

  const commitRename = () => {
    const trimmed = draft.trim();
    setEditing(false);
    if (trimmed && trimmed !== displayTitle) {
      p.onRenameTitle(trimmed);
    }
  };

  return (
    <header className="tn-context-header">
      <div className="tn-header-left">
        {p.sidebarCollapsed && (
          <button
            type="button"
            className="tn-icon-ghost"
            title="展开侧栏"
            onClick={p.onExpandSidebar}
          >
            <PanelLeftIcon size={15} />
          </button>
        )}
        {editing ? (
          <input
            className="tn-header-rename-input"
            autoFocus
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commitRename}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) {
                return;
              }
              if (e.key === 'Enter') {
                e.preventDefault();
                commitRename();
              } else if (e.key === 'Escape') {
                setEditing(false);
              }
            }}
          />
        ) : (
          <h1
            className="tn-session-heading"
            title={`${displayTitle}（双击重命名）`}
            onDoubleClick={() => {
              setDraft(displayTitle);
              setEditing(true);
            }}
          >
            {displayTitle}
          </h1>
        )}
        {fullPath ? (
          <button
            type="button"
            className="tn-target-pill"
            title={`${isWs ? '工作空间' : '项目'}: ${fullPath}（点击切换）`}
            onClick={p.onSwitchTarget}
          >
            {isWs ? (
              <WorkspaceIcon size={12} className="tn-kind-icon kind-workspace" />
            ) : (
              <FolderIcon size={12} className="tn-kind-icon kind-project" />
            )}
            <span>{targetName}</span>
          </button>
        ) : (
          <button
            type="button"
            className="tn-target-pill"
            title="未绑定项目 · 可纯对话，执行本机操作会请求授权（点击绑定项目或工作空间）"
            onClick={p.onSwitchTarget}
          >
            <span>未绑定项目 · 授权可用</span>
          </button>
        )}
      </div>

      <div className="tn-header-right">
        <RunningTasksPill runningSessions={p.runningSessions} onSelectSession={p.onSelectSession} />
        {fullPath && (
          <button
            type="button"
            className="tn-btn-subtle"
            title={`在 ${editorLabel} 中打开当前${isWs ? '工作空间' : '项目'}`}
            onClick={p.onOpenInEditor}
          >
            <ExternalIcon size={13} />
            <span>在 {editorLabel} 打开</span>
          </button>
        )}
        {p.canExport && (
          <button
            type="button"
            className="tn-icon-ghost"
            title="导出为 Markdown"
            onClick={p.onExport}
          >
            <DownloadIcon size={15} />
          </button>
        )}
        <button
          type="button"
          className={`tn-icon-ghost tn-diag-btn${p.hasError ? ' has-error' : ''}`}
          title={p.hasError ? '本会话出现异常，点击导出诊断并反馈' : '导出当前会话诊断并反馈'}
          aria-label="导出当前会话诊断并反馈"
          onClick={p.onExportDiagnostics}
        >
          <BugIcon size={15} />
          {p.hasError && <span className="tn-diag-dot" aria-hidden="true" />}
        </button>
        <button type="button" className="tn-icon-ghost" title="快速切换" onClick={p.onOpenPalette}>
          <CommandIcon size={15} />
        </button>
        <button
          type="button"
          className={`tn-icon-ghost tn-inspector-btn${p.inspectorOpen ? ' active' : ''}`}
          title="上下文工作台（项目 / 变更 / Git）"
          onClick={p.onToggleInspector}
        >
          <PanelRightIcon size={15} />
          {p.changeCount > 0 && <span className="tn-badge-count">{p.changeCount}</span>}
        </button>
      </div>
    </header>
  );
};

function shortName(path: string): string {
  if (!path) {
    return '';
  }
  const base = path.split('/').filter(Boolean).pop() ?? path;
  return base.replace(/\.code-workspace$/i, '');
}
