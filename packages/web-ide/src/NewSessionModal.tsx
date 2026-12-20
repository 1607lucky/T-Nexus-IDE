import React, { useEffect, useMemo, useState } from 'react';
import type { SessionMode } from '@chat/types';
import {
  createTarget,
  createWorktree,
  getTargets,
  pickNativeDialog,
  registerTarget,
  TargetKind,
  WorkspaceState,
  WorkspaceTarget,
} from './api';
import { CloseIcon, FolderIcon, WorkspaceIcon } from './Icons';
import { Picker } from './Picker';
import { InlineCreateForm, TargetList } from './TargetSections';

interface NewSessionModalProps {
  open: boolean;
  intent?: 'new' | 'bind';
  currentWorkspace: WorkspaceState | null;
  presetTarget?: WorkspaceTarget | null;
  onClose: () => void;
  onConfirm: (target: WorkspaceTarget, title: string, mode: SessionMode) => Promise<void> | void;
  onNotify?: (message: string, kind?: 'info' | 'success' | 'error') => void;
}

type ModalPicker = 'existing' | 'parent' | null;

function useNewSessionState(
  open: boolean,
  currentWorkspace: WorkspaceState | null,
  presetTarget?: WorkspaceTarget | null
) {
  const [kind, setKind] = useState<TargetKind>('project');
  const [mode, setMode] = useState<SessionMode>('agent');
  const [targets, setTargets] = useState<WorkspaceTarget[]>([]);
  const [selectedPath, setSelectedPath] = useState('');
  const [title, setTitle] = useState('');
  const [useWorktree, setUseWorktree] = useState(false);
  const [showCreate, setShowCreate] = useState(false);
  const [createName, setCreateName] = useState('');
  const [parentDir, setParentDir] = useState('');
  const [picker, setPicker] = useState<ModalPicker>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) {
      return;
    }
    const defaultKind: TargetKind =
      presetTarget?.kind ?? (currentWorkspace?.workspace_file ? 'workspace' : 'project');
    const currentPath =
      presetTarget?.path ?? currentWorkspace?.workspace_file ?? currentWorkspace?.primary ?? '';
    setKind(defaultKind);
    setMode('agent');
    setTitle('');
    setUseWorktree(false);
    setCreateName('');
    setError('');
    setPicker(null);
    void getTargets()
      .then((res) => {
        setTargets(res.targets);
        setParentDir(res.defaultParent);
        const ofKind = res.targets.filter((t) => t.kind === defaultKind);
        const initial = ofKind.find((t) => t.path === currentPath)?.path ?? ofKind[0]?.path ?? '';
        setSelectedPath(initial);
        setShowCreate(ofKind.length === 0);
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  }, [open, currentWorkspace?.primary, currentWorkspace?.workspace_file, presetTarget]);

  return {
    kind,
    setKind,
    mode,
    setMode,
    targets,
    setTargets,
    selectedPath,
    setSelectedPath,
    title,
    setTitle,
    useWorktree,
    setUseWorktree,
    showCreate,
    setShowCreate,
    createName,
    setCreateName,
    parentDir,
    setParentDir,
    picker,
    setPicker,
    error,
    setError,
    busy,
    setBusy,
  };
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
  const s = useNewSessionState(open, currentWorkspace, presetTarget);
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
    if (!selected) {
      return;
    }
    s.setBusy(true);
    s.setError('');
    try {
      let target = selected;
      if (s.useWorktree) {
        const wt = await createWorktree(selected.path, s.title.trim() || selected.name);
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
      <div className="tn-modal tn-session-modal" onClick={(e) => e.stopPropagation()}>
        <div className="tn-modal-head">
          <div>
            <h2>{isBind ? '绑定项目或工作空间' : '创建新会话'}</h2>
            <p className="tn-modal-sub">
              {isBind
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
            className={s.kind === 'project' ? 'active' : ''}
            onClick={() => switchKind('project')}
          >
            <FolderIcon size={14} />
            <span>项目（文件夹）</span>
          </button>
          <button
            type="button"
            className={s.kind === 'workspace' ? 'active' : ''}
            onClick={() => switchKind('workspace')}
          >
            <WorkspaceIcon size={14} />
            <span>工作空间 (.code-workspace)</span>
          </button>
        </div>

        {s.error && <div className="tn-alert-error">{s.error}</div>}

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

        {!isBind && (
          <div className="tn-form-grid">
            <label className="tn-field">
              <span className="tn-field-label">会话标题（可选）</span>
              <input
                value={s.title}
                placeholder={selected ? `默认使用「${selected.name}」` : '新对话'}
                onChange={(e) => s.setTitle(e.target.value)}
              />
            </label>
            <label className="tn-field">
              <span className="tn-field-label">初始模式</span>
              <select value={s.mode} onChange={(e) => s.setMode(e.target.value as SessionMode)}>
                <option value="agent">Agent（自动协作）</option>
                <option value="plan">Plan（先规划）</option>
                <option value="ask">Ask（仅问答）</option>
                <option value="debug">Debug（排查问题）</option>
              </select>
            </label>
          </div>
        )}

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

        <div className="tn-modal-actions">
          <button type="button" className="tn-btn-subtle" onClick={onClose} disabled={s.busy}>
            取消
          </button>
          <button
            type="button"
            className="tn-btn-primary"
            disabled={!selected || s.busy}
            onClick={() => void handleSubmit()}
          >
            {isBind ? '绑定到当前会话' : '开始会话'}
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
