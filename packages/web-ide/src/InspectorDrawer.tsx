import React, { useEffect, useMemo, useState } from 'react';
import type { CheckpointBadge, OpenChatTab, TodoView } from '@chat/types';
import { CustomEditor, WorkspaceState } from './api';
import type { FileDiffData } from './DiffModal';
import { GitPanel, QuickRunnerSection } from './GitPanel';
import { CloseIcon, FolderIcon, PlusIcon, RefreshIcon, SparklesIcon, WorkspaceIcon } from './Icons';
import { InspectorChangesTab } from './InspectorChangesTab';
import { InspectorRootsTab } from './InspectorRootsTab';
import { SelectMenu } from './SelectMenu';

type InspectorTab = 'roots' | 'changes' | 'git' | 'terminal';

interface InspectorDrawerProps {
  open: boolean;
  workspace: WorkspaceState | null;
  checkpoints: CheckpointBadge[];
  todos: TodoView[];
  indexing: boolean;
  indexLabel: string;
  activeTab?: OpenChatTab;
  onClose: () => void;
  onSwitchTarget: () => void;
  onAddFolder: () => void;
  preferredEditor?: string;
  customEditors: CustomEditor[];
  onSaveCustomEditors: (next: CustomEditor[]) => void;
  onOpenPath: (path?: string, editor?: string, label?: string) => void;
  onUndoCheckpoint: (id: string) => void;
  onKeepCheckpoint: (id: string) => void;
  onKeepAll: () => void;
  onReindex: () => void;
  onOpenDiff: (diff: FileDiffData) => void;
  onNotify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

export const InspectorDrawer: React.FC<InspectorDrawerProps> = (p) => {
  const roots = useMemo(() => p.workspace?.roots ?? [], [p.workspace?.roots]);
  const isWorkspace = Boolean(p.workspace?.workspace_file) || roots.length > 1;
  const fullPath = p.workspace?.workspace_file ?? p.workspace?.primary ?? '';
  const targetName = shortName(fullPath);

  const [selectedRoot, setSelectedRoot] = useState<string>(p.workspace?.primary ?? roots[0] ?? '');
  const [tab, setTab] = useState<InspectorTab>('git');

  useEffect(() => {
    const nextRoot = p.workspace?.primary ?? roots[0] ?? '';
    setSelectedRoot((prev) => (prev && roots.includes(prev) ? prev : nextRoot));
  }, [p.workspace?.primary, roots]);

  useEffect(() => {
    if (!p.open) {
      return;
    }
    if (p.checkpoints.length > 0 || p.todos.length > 0) {
      setTab('changes');
    } else if (isWorkspace) {
      setTab('roots');
    } else {
      setTab('git');
    }
    // Only pick default tab when opening the drawer or switching workspace;
    // do not yank the user away from Git/Terminal when new edits arrive.
  }, [p.open, fullPath, isWorkspace]);

  const uniqueChangeFiles = useMemo(
    () => new Set(p.checkpoints.map((cp) => cp.filePath || cp.checkpointId)).size,
    [p.checkpoints]
  );

  if (!p.open) {
    return null;
  }

  const effectiveRoot = selectedRoot || p.workspace?.primary || roots[0] || '';
  const indexed = Boolean(p.indexLabel) && !p.indexLabel.toLowerCase().includes('error');
  const indexState = p.indexing ? 'indexing' : indexed ? 'ready' : 'idle';
  const indexText = p.indexing ? '索引中…' : indexed ? p.indexLabel : '尚未索引';

  const copyPath = () => {
    if (!fullPath) {
      return;
    }
    void navigator.clipboard
      ?.writeText(fullPath)
      .then(() => p.onNotify('已复制路径到剪贴板', 'info'))
      .catch(() => undefined);
  };

  const tabs: { id: InspectorTab; label: string; count?: number }[] = isWorkspace
    ? [
        { id: 'roots', label: '项目', count: roots.length },
        { id: 'changes', label: '变更', count: uniqueChangeFiles || p.todos.length },
        { id: 'git', label: 'Git 与终端' },
      ]
    : [
        { id: 'changes', label: '变更', count: uniqueChangeFiles || p.todos.length },
        { id: 'git', label: 'Git' },
        { id: 'terminal', label: '终端' },
      ];

  const activeTabId = tabs.some((t) => t.id === tab) ? tab : tabs[0].id;

  return (
    <aside className="tn-inspector" aria-label="上下文工作台">
      <div className="tn-inspector-identity">
        <div className="tn-identity-top">
          <div className="tn-identity-title">
            {!fullPath ? (
              <SparklesIcon size={14} className="tn-kind-icon" />
            ) : isWorkspace ? (
              <WorkspaceIcon size={14} className="tn-kind-icon kind-workspace" />
            ) : (
              <FolderIcon size={14} className="tn-kind-icon kind-project" />
            )}
            <span className="tn-truncate">{fullPath ? targetName : '纯对话模式'}</span>
          </div>
          <div className="tn-identity-actions">
            <button type="button" className="tn-link-btn" onClick={p.onSwitchTarget}>
              {fullPath ? '切换' : '绑定'}
            </button>
            <button
              type="button"
              className="tn-icon-ghost"
              aria-label="收起右侧面板"
              onClick={p.onClose}
            >
              <CloseIcon size={14} />
            </button>
          </div>
        </div>

        {fullPath && (
          <>
            <div className="tn-identity-sub">
              <span className="tn-identity-badge">
                {isWorkspace ? `工作空间 · ${roots.length} 个目录` : '项目'}
              </span>
              <button
                type="button"
                className="tn-identity-path tn-truncate"
                title={`${fullPath}（点击复制）`}
                onClick={copyPath}
              >
                {compactPath(fullPath)}
              </button>
            </div>
            <div className="tn-identity-index">
              <span className={`tn-index-dot ${indexState}`} />
              <span className="tn-truncate" title={indexText}>
                {indexText}
              </span>
              <div className="tn-identity-index-actions">
                {!isWorkspace && (
                  <button
                    type="button"
                    className="tn-link-btn"
                    title="添加文件夹升级为多根目录工作空间"
                    onClick={p.onAddFolder}
                  >
                    <PlusIcon size={11} />
                    <span>加目录</span>
                  </button>
                )}
                <button
                  type="button"
                  className="tn-link-btn"
                  disabled={p.indexing}
                  onClick={p.onReindex}
                >
                  <RefreshIcon size={11} />
                  <span>{p.indexing ? '索引中' : '重建'}</span>
                </button>
              </div>
            </div>
          </>
        )}
      </div>

      {!fullPath ? (
        <div className="tn-inspector-scroll">
          <div className="tn-unbound-card">
            <div className="tn-unbound-title">未绑定本地项目或工作空间</div>
            <p className="tn-unbound-desc">
              绑定后可在此查看项目成员目录、代码索引、AI 文件变更、Git 状态与快捷终端。
            </p>
            <button
              type="button"
              className="tn-btn-primary tn-btn-block"
              onClick={p.onSwitchTarget}
            >
              绑定项目或工作空间
            </button>
          </div>
          {(p.todos.length > 0 || (p.activeTab?.messages.length ?? 0) > 0) && (
            <InspectorChangesTab
              checkpoints={p.checkpoints}
              todos={p.todos}
              activeTab={p.activeTab}
              preferredEditor={p.preferredEditor}
              customEditors={p.customEditors}
              onSaveCustomEditors={p.onSaveCustomEditors}
              onOpenPath={p.onOpenPath}
              onUndoCheckpoint={p.onUndoCheckpoint}
              onKeepCheckpoint={p.onKeepCheckpoint}
              onKeepAll={p.onKeepAll}
            />
          )}
        </div>
      ) : (
        <>
          <div className="tn-insp-tabs" role="tablist" aria-label="上下文视图">
            {tabs.map((item) => (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={activeTabId === item.id}
                className={`tn-insp-tab${activeTabId === item.id ? ' active' : ''}`}
                onClick={() => setTab(item.id)}
              >
                <span>{item.label}</span>
                {typeof item.count === 'number' && item.count > 0 && (
                  <span className="tn-insp-tab-badge">{item.count}</span>
                )}
              </button>
            ))}
          </div>

          <div className="tn-inspector-scroll">
            {activeTabId === 'roots' && isWorkspace && (
              <InspectorRootsTab
                roots={roots}
                primary={p.workspace?.primary ?? null}
                selectedRoot={effectiveRoot}
                preferredEditor={p.preferredEditor}
                customEditors={p.customEditors}
                onSaveCustomEditors={p.onSaveCustomEditors}
                onSelectRoot={setSelectedRoot}
                onOpenRootGit={(root) => {
                  setSelectedRoot(root);
                  setTab('git');
                }}
                onOpenPath={p.onOpenPath}
                onAddFolder={p.onAddFolder}
              />
            )}

            {activeTabId === 'changes' && (
              <InspectorChangesTab
                checkpoints={p.checkpoints}
                todos={p.todos}
                activeTab={p.activeTab}
                preferredEditor={p.preferredEditor}
                customEditors={p.customEditors}
                onSaveCustomEditors={p.onSaveCustomEditors}
                onOpenPath={p.onOpenPath}
                onUndoCheckpoint={p.onUndoCheckpoint}
                onKeepCheckpoint={p.onKeepCheckpoint}
                onKeepAll={p.onKeepAll}
              />
            )}

            {activeTabId === 'git' && (
              <div className="tn-insp-tab-body">
                {isWorkspace && roots.length > 1 && (
                  <div className="tn-root-picker">
                    <label htmlFor="tn-root-select">目标项目</label>
                    <SelectMenu
                      id="tn-root-select"
                      className="tn-select-flex"
                      ariaLabel="目标项目"
                      value={effectiveRoot}
                      options={roots.map((r) => ({ value: r, label: shortName(r) }))}
                      onChange={setSelectedRoot}
                    />
                  </div>
                )}
                <GitPanel
                  rootPath={effectiveRoot}
                  onOpenDiff={p.onOpenDiff}
                  onNotify={p.onNotify}
                />
                {isWorkspace && <QuickRunnerSection rootPath={effectiveRoot} />}
              </div>
            )}

            {activeTabId === 'terminal' && !isWorkspace && (
              <div className="tn-insp-tab-body">
                <QuickRunnerSection rootPath={effectiveRoot} />
              </div>
            )}
          </div>
        </>
      )}
    </aside>
  );
};

function shortName(path: string): string {
  const base = path.split('/').filter(Boolean).pop() ?? path;
  return base.replace(/\.code-workspace$/i, '');
}

function compactPath(fullPath: string): string {
  const parts = fullPath.split('/').filter(Boolean);
  return parts.length <= 3 ? fullPath : `…/${parts.slice(-3).join('/')}`;
}
