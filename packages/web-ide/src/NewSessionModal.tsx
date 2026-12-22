import React, { useEffect, useMemo } from 'react';
import type { SessionMode } from '@chat/types';
import {
  createTarget,
  createWorktree,
  pickNativeDialog,
  registerTarget,
  TargetKind,
  WorkspaceState,
  WorkspaceTarget,
} from './api';
import { CloseIcon, FolderIcon, SparklesIcon, WorkspaceIcon } from './Icons';
import { SelectMenu } from './SelectMenu';
import { useNewSessionState } from './newSessionState';
import { Picker } from './Picker';
import { InlineCreateForm, TargetList } from './TargetSections';

interface NewSessionModalProps {
  open: boolean;
  intent?: 'new' | 'bind';
  currentWorkspace: WorkspaceState | null;
  presetTarget?: WorkspaceTarget | null;
  onClose: () => void;
  onConfirm: (
    target: WorkspaceTarget | null,
    title: string,
    mode: SessionMode
  ) => Promise<void> | void;
  onNotify?: (message: string, kind?: 'info' | 'success' | 'error') => void;
}

export const NewSessionModal: React.FC<NewSessionModalProps> = ({
  open,
  intent = 'new',
  currentWorkspace,
  presetTarget,
  onClose,
  onConfirm,
  onNotify,
}) => {
  const s = useNewSessionState(open, intent, currentWorkspace, presetTarget);
  const filtered = useMemo(() => s.targets.filter((t) => t.kind === s.kind), [s.targets, s.kind]);
  const selected = useMemo(
    () => s.targets.find((t) => t.path === s.selectedPath && t.kind === s.kind) ?? null,
    [s.targets, s.selectedPath, s.kind]
  );

  useEffect(() => {
    if (!open) {
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) {
    return null;
  }

  const label = s.kind === 'project' ? '项目' : '工作空间';
  const isBind = intent === 'bind';

  const switchKind = (nextKind: TargetKind) => {
    s.setKind(nextKind);
    s.setUnbound(false);
    if (nextKind !== 'project') {
      s.setUseWorktree(false);
    }
    s.setError('');
    const nextList = s.targets.filter((t) => t.kind === nextKind);
    s.setSelectedPath(nextList[0]?.path ?? '');
    s.setShowCreate(nextList.length === 0);
  };

  const handleCreate = async () => {
    if (!s.createName.trim()) {
      s.setError(`请输入${label}名称`);
      return;
    }
    if (!s.parentDir.trim()) {
      s.setError('请选择创建位置');
      return;
    }
    s.setBusy(true);
    s.setError('');
    try {
      const res = await createTarget(s.kind, s.parentDir.trim(), s.createName.trim());
      s.setTargets(res.targets);
      s.setKind(res.target.kind);
      s.setSelectedPath(res.target.path);
      s.setCreateName('');
      s.setShowCreate(false);
      onNotify?.(`已创建${label}「${res.target.name}」并自动选中`, 'success');
    } catch (err: unknown) {
      s.setError(err instanceof Error ? err.message : String(err));
    } finally {
      s.setBusy(false);
    }
  };

  const handlePickExisting = async (path: string) => {
    s.setPicker(null);
    s.setBusy(true);
    s.setError('');
    try {
      const res = await registerTarget(path);
      s.setTargets(res.targets);
      s.setKind(res.target.kind);
      s.setSelectedPath(res.target.path);
      s.setShowCreate(false);
      onNotify?.(`已选中「${res.target.name}」`, 'success');
    } catch (err: unknown) {
      s.setError(err instanceof Error ? err.message : String(err));
    } finally {
      s.setBusy(false);
    }
  };

  const openNativeBrowse = async () => {
    s.setBusy(true);
    s.setError('');
    try {
      const mode = s.kind === 'project' ? 'folder' : 'workspace';
      const prompt =
        s.kind === 'project' ? '选择已有项目目录' : '选择已有工作空间 (.code-workspace)';
      const picked = await pickNativeDialog(mode, prompt, s.parentDir || undefined);
      if (!picked.cancelled && picked.path) {
        await handlePickExisting(picked.path);
      }
    } catch {
      s.setPicker('existing');
    } finally {
      s.setBusy(false);
    }
  };

  const openNativeParent = async () => {
    s.setBusy(true);
    s.setError('');
    try {
      const picked = await pickNativeDialog(
        'folder',
        `选择新${label}的创建位置`,
        s.parentDir || undefined
      );
      if (!picked.cancelled && picked.path) {
        s.setParentDir(picked.path);
      }
    } catch {
      s.setPicker('parent');
    } finally {
      s.setBusy(false);
    }
  };

  const handleSubmit = async () => {
    if (!s.unbound && !selected) {
      return;
    }
    s.setBusy(true);
    s.setError('');
    try {
      if (s.unbound) {
        await onConfirm(null, s.title.trim(), s.mode);
        return;
      }
      let target = selected as WorkspaceTarget;
      if (s.useWorktree && s.kind === 'project') {
        const wt = await createWorktree(target.path, s.title.trim() || target.name);
        target = wt.target;
        onNotify?.(`已创建独立 Git Worktree「${target.name}」`, 'success');
      }
      await onConfirm(target, s.title.trim(), s.mode);
    } catch (err: unknown) {
      s.setError(err instanceof Error ? err.message : String(err));
    } finally {
      s.setBusy(false);
    }
  };

  return (
    <div className="tn-modal-backdrop" role="dialog" aria-label="创建新会话" onClick={onClose}>
      <div
        className={`tn-modal tn-session-modal${isBind ? ' bind' : ''}`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="tn-modal-head">
          <div>
            <h2>
              {s.unbound
                ? isBind
                  ? '解除项目绑定'
                  : '创建新会话'
                : isBind
                  ? '绑定项目或工作空间'
                  : '创建新会话'}
            </h2>
            <p className="tn-modal-sub">
              {s.unbound
                ? '不绑定任何文件夹或工作空间；可纯对话，需要执行本机操作时会先请求授权审批'
                : isBind
                  ? '将当前会话绑定到指定项目或工作空间，支持直接创建并自动选中'
                  : '选择要协作的项目或工作空间，支持直接创建并自动选中'}
            </p>
          </div>
          <button type="button" className="tn-icon-ghost" aria-label="关闭" onClick={onClose}>
            <CloseIcon size={16} />
          </button>
        </div>

        <div className="tn-segmented" role="tablist">
          <button
            type="button"
            className={!s.unbound && s.kind === 'project' ? 'active' : ''}
            onClick={() => switchKind('project')}
          >
            <FolderIcon size={14} />
            <span>项目</span>
          </button>
          <button
            type="button"
            className={!s.unbound && s.kind === 'workspace' ? 'active' : ''}
            onClick={() => switchKind('workspace')}
          >
            <WorkspaceIcon size={14} />
            <span>工作空间</span>
          </button>
          <button
            type="button"
            className={s.unbound ? 'active' : ''}
            onClick={() => {
              s.setUnbound(true);
              s.setUseWorktree(false);
              s.setError('');
            }}
          >
            <SparklesIcon size={14} />
            <span>不绑定</span>
          </button>
        </div>

        <p className="tn-option-hint tn-session-hint">{targetHint(s)}</p>

        <div className="tn-session-body">
          {s.error && <div className="tn-alert-error">{s.error}</div>}

          {!s.unbound && (
            <>
              <TargetList
                label={label}
                items={filtered}
                selectedPath={s.selectedPath}
                showCreate={s.showCreate}
                onSelect={s.setSelectedPath}
                onBrowse={() => void openNativeBrowse()}
                onToggleCreate={() => s.setShowCreate((prev) => !prev)}
              />

              {s.showCreate && (
                <InlineCreateForm
                  label={label}
                  name={s.createName}
                  parentDir={s.parentDir}
                  busy={s.busy}
                  onNameChange={s.setCreateName}
                  onParentChange={s.setParentDir}
                  onBrowseParent={() => void openNativeParent()}
                  onCreate={() => void handleCreate()}
                />
              )}
            </>
          )}

          {!isBind && (
            <div className="tn-form-grid">
              <label className="tn-field">
                <span className="tn-field-label">会话标题（可选）</span>
                <input
                  value={s.title}
                  placeholder={
                    s.unbound ? '新对话' : selected ? `默认使用「${selected.name}」` : '新对话'
                  }
                  onChange={(e) => s.setTitle(e.target.value)}
                />
              </label>
              <div className="tn-field">
                <span className="tn-field-label">初始模式</span>
                <SelectMenu
                  ariaLabel="初始模式"
                  value={s.mode}
                  options={[
                    { value: 'agent', label: 'Agent' },
                    { value: 'plan', label: 'Plan' },
                    { value: 'ask', label: 'Ask' },
                    { value: 'debug', label: 'Debug' },
                  ]}
                  onChange={(mode) => s.setMode(mode as SessionMode)}
                />
              </div>
            </div>
          )}
          {!isBind && <p className="tn-option-hint">{modeHint(s.mode)}</p>}

          {!s.unbound && s.kind === 'project' && (
            <label className="tn-toggle-row">
              <span className="tn-toggle-meta">
                <strong>在独立 Git Worktree 中运行</strong>
                <small>自动创建独立分支与工作目录，避免多会话并行修改冲突</small>
              </span>
              <input
                type="checkbox"
                checked={s.useWorktree}
                onChange={(e) => s.setUseWorktree(e.target.checked)}
              />
            </label>
          )}
        </div>

        <div className="tn-modal-actions">
          <button type="button" className="tn-btn-subtle" onClick={onClose} disabled={s.busy}>
            取消
          </button>
          <button
            type="button"
            className="tn-btn-primary"
            disabled={(!s.unbound && !selected) || s.busy}
            onClick={() => void handleSubmit()}
          >
            {isBind ? (s.unbound ? '解除绑定' : '绑定到当前会话') : '开始会话'}
          </button>
        </div>
      </div>

      {s.picker === 'existing' && (
        <Picker
          title={s.kind === 'project' ? '选择已有项目目录' : '选择已有工作空间'}
          mode="workspace"
          confirmLabel={s.kind === 'project' ? '选择此项目' : '选择此目录'}
          onCancel={() => s.setPicker(null)}
          onPick={(path) => void handlePickExisting(path)}
        />
      )}
      {s.picker === 'parent' && (
        <Picker
          title={`选择新${label}的创建位置`}
          mode="create"
          confirmLabel="选择此目录"
          onCancel={() => s.setPicker(null)}
          onPick={(dir) => {
            s.setParentDir(dir);
            s.setPicker(null);
          }}
        />
      )}
    </div>
  );
};

function targetHint(s: { unbound: boolean; kind: TargetKind }): string {
  if (s.unbound) {
    return '适用场景：不绑定项目，可纯对话；需要执行本机操作时会先弹出授权审批。';
  }
  if (s.kind === 'workspace') {
    return '适用场景：多项目或多根目录 .code-workspace，AI 可同时读写多个项目。';
  }
  return '适用场景：单个本地项目文件夹，AI 可读取代码、修改文件并执行命令。';
}

function modeHint(mode: SessionMode): string {
  switch (mode) {
    case 'agent':
      return '适用场景：需要自动读写文件、执行命令并完成多步任务的协作会话。';
    case 'plan':
      return '适用场景：先梳理思路与实施方案，不直接修改文件。';
    case 'ask':
      return '适用场景：只做问答和代码解释，不调用写入工具。';
    case 'debug':
      return '适用场景：排查报错、定位缺陷并验证修复。';
    default:
      return '';
  }
}
