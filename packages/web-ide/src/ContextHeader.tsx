import React, { useState } from 'react';
import { CustomEditor, WorkspaceState } from './api';
import {
  BugIcon,
  CommandIcon,
  DownloadIcon,
  FolderIcon,
  PanelLeftIcon,
  PanelRightIcon,
  WorkspaceIcon,
} from './Icons';
import { OpenWithMenu } from './OpenWithMenu';
import { RunningTasksPill } from './RunningTasksPill';

interface ContextHeaderProps {
  title: string;
  workspace: WorkspaceState | null;
  preferredEditor?: string;
  customEditors: CustomEditor[];
  sidebarCollapsed: boolean;
  inspectorOpen: boolean;
  changeCount: number;
  canExport: boolean;
  hasError?: boolean;
  onExpandSidebar: () => void;
  onRenameTitle: (nextTitle: string) => void;
  onSwitchTarget: () => void;
  onOpenInEditor: (editor: string, label: string) => void;
  onSaveCustomEditors: (next: CustomEditor[]) => void;
  onExport: () => void;
  onExportDiagnostics: () => void;
  onOpenPalette: () => void;
  onToggleInspector: () => void;
  runningSessions?: { id: string; title: string }[];
  onSelectSession?: (id: string) => void;
  connectionStatus?: 'connected' | 'reconnecting';
  connectionAttempt?: number;
  frontendOutdated?: boolean;
  onReconnect?: () => void;
}

export const ContextHeader: React.FC<ContextHeaderProps> = (p) => {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const isWs = Boolean(p.workspace?.workspace_file);
  const fullPath = p.workspace?.workspace_file ?? p.workspace?.primary ?? '';
  const targetName = shortName(fullPath);
  const displayTitle = p.title === 'New Chat' ? '新对话' : p.title;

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
        <button
          type="button"
          className={`tn-conn-lamp ${
            p.connectionStatus === 'reconnecting'
              ? 'reconnecting'
              : p.frontendOutdated
                ? 'updated'
                : 'connected'
          }`}
          title={
            p.connectionStatus === 'reconnecting'
              ? `与本地服务断开，正在重连${(p.connectionAttempt ?? 0) > 1 ? `（第 ${p.connectionAttempt} 次）` : ''}，点击立即重试`
              : p.frontendOutdated
                ? '本地服务已更新，点击刷新加载最新界面'
                : '本地服务已连接'
          }
          aria-label={
            p.connectionStatus === 'reconnecting'
              ? '本地服务重连中'
              : p.frontendOutdated
                ? '本地服务已更新，点击刷新'
                : '本地服务已连接'
          }
          onClick={() => {
            if (p.connectionStatus === 'reconnecting') {
              p.onReconnect?.();
            } else if (p.frontendOutdated) {
              window.location.reload();
            }
          }}
        >
          <span className="tn-conn-lamp-dot" aria-hidden="true" />
        </button>
        <RunningTasksPill runningSessions={p.runningSessions} onSelectSession={p.onSelectSession} />
        {fullPath && (
          <OpenWithMenu
            preferredEditor={p.preferredEditor}
            customEditors={p.customEditors}
            onOpen={p.onOpenInEditor}
            onSaveCustomEditors={p.onSaveCustomEditors}
          />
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
