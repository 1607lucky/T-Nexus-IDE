import { useEffect, useState } from 'react';
import type { SessionMode } from '@chat/types';
import { getTargets, TargetKind, WorkspaceState, WorkspaceTarget } from './api';

type ModalPicker = 'existing' | 'parent' | null;

export function useNewSessionState(
  open: boolean,
  intent: 'new' | 'bind',
  currentWorkspace: WorkspaceState | null,
  presetTarget?: WorkspaceTarget | null
) {
  const [kind, setKind] = useState<TargetKind>('project');
  const [unbound, setUnbound] = useState(false);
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
    setUnbound(
      intent === 'bind' && !currentWorkspace?.primary && !currentWorkspace?.workspace_file
    );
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
  }, [open, intent, currentWorkspace?.primary, currentWorkspace?.workspace_file, presetTarget]);

  return {
    kind,
    setKind,
    unbound,
    setUnbound,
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
