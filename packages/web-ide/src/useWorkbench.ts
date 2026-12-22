import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChatStateSnapshot, SessionMode, SessionTarget } from '@chat/types';
import {
  closeWorkspace,
  addWorkspaceFolder,
  getSettings,
  getTargets,
  getWorkspace,
  openInExternalEditor,
  openWorkspace,
  pickNativeDialog,
  removeTarget,
  saveSettings,
  ThemeMode,
  WebSettings,
  WorkspaceState,
  WorkspaceTarget,
} from './api';
import { postToHost } from '@chat/services/host';
import { dispatchChatAction, dispatchNewChatSession } from './chatActions';
import type { FileDiffData } from './DiffModal';
import { connectHostBridge } from './hostBridge';
import { useInspectorOpen } from './inspectorPrefs';
import type { UnifiedSession } from './Sidebar';
import { hexToRgba, lighten, resolveTheme } from './theme';
import { persistSidebarCollapsed, readSidebarCollapsed } from './sidebarPrefs';
import { useToasts } from './Toast';

interface PendingSession {
  title: string;
  mode: SessionMode;
  target: SessionTarget;
}

export function useWorkbench() {
  const [hydrated, setHydrated] = useState(false);
  const [workspace, setWorkspace] = useState<WorkspaceState | null>(null);
  const [targets, setTargets] = useState<WorkspaceTarget[]>([]);
  const [settings, setSettings] = useState<WebSettings | null>(null);
  const [snapshot, setSnapshot] = useState<ChatStateSnapshot | null>(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(readSidebarCollapsed);
  const [inspectorOpen, setInspectorOpen] = useInspectorOpen(workspace);
  const [newSessionOpen, setNewSessionOpen] = useState(false);
  const [modalIntent, setModalIntent] = useState<'new' | 'bind'>('new');
  const [presetTarget, setPresetTarget] = useState<WorkspaceTarget | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [activeDiff, setActiveDiff] = useState<FileDiffData | null>(null);
  const [pendingSession, setPendingSession] = useState<PendingSession | null>(null);
  const toast = useToasts();

  const resolvedTheme = resolveTheme(settings?.theme);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', resolvedTheme);
    document.documentElement.style.backgroundColor =
      resolvedTheme === 'light' ? '#ffffff' : '#16171a';
    try {
      localStorage.setItem('tnexus-theme', resolvedTheme);
    } catch {
      // ignore storage quota errors
    }
  }, [resolvedTheme]);

  useEffect(() => {
    // Empty or the legacy olive default both mean "follow the theme accent"
    // (JetBrains blue); only a user-picked color overrides it.
    const LEGACY_ACCENT = '#6f8f3f';
    const accent = settings?.accent?.trim().toLowerCase();
    if (!accent || accent === LEGACY_ACCENT) {
      return;
    }
    const root = document.documentElement;
    root.style.setProperty('--accent', accent);
    root.style.setProperty('--accent-hover', lighten(accent, 0.12));
    root.style.setProperty('--accent-soft', hexToRgba(accent, 0.16));
  }, [settings?.accent]);

  // Persist the sidebar collapse state; while expanded, keep stamping the
  // last-used time so the auto-collapse-after-idle check stays fresh.
  useEffect(() => {
    persistSidebarCollapsed(sidebarCollapsed);
  }, [sidebarCollapsed]);

  const refreshData = useCallback(() => {
    void Promise.all([getWorkspace(), getTargets(), getSettings()])
      .then(([ws, tgt, cfg]) => {
        setWorkspace(ws);
        setTargets(tgt.targets);
        setSettings(cfg);
        if (ws.primary || ws.workspace_file) {
          postToHost('index/status');
        }
      })
      .catch(() => undefined)
      .finally(() => setHydrated(true));
  }, []);

  useEffect(() => connectHostBridge(), []);
  useEffect(() => {
    refreshData();
  }, [refreshData]);

  useEffect(() => {
    const onDiff = (e: Event) => {
      const detail = (e as CustomEvent<FileDiffData>).detail;
      if (detail?.filePath) {
        setActiveDiff(detail);
      }
    };
    window.addEventListener('tnexus-open-diff', onDiff);
    // After a daemon restart the index pill can hold a stale value; re-query.
    const onDaemonRestart = () => {
      if (workspace?.primary || workspace?.workspace_file) {
        postToHost('index/status');
      }
    };
    window.addEventListener('message', (event) => {
      const data = event as MessageEvent;
      if (data.data?.type === 'ui/daemonRestarted') {
        onDaemonRestart();
      }
    });
    return () => {
      window.removeEventListener('tnexus-open-diff', onDiff);
    };
  }, [workspace?.primary, workspace?.workspace_file]);

  useEffect(() => {
    const onUpdate = (event: MessageEvent) => {
      const data = event.data as
        { type?: string; payload?: { latestVersion?: string } } | undefined;
      if (data?.type === 'ui/updateAvailable' && data.payload?.latestVersion) {
        toast.push(
          `发现新版本 ${data.payload.latestVersion}，可在设置中心「关于与更新」中升级`,
          'info'
        );
      }
    };
    window.addEventListener('message', onUpdate);
    return () => window.removeEventListener('message', onUpdate);
  }, [toast]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) {
        return;
      }
      const key = e.key.toLowerCase();
      if (key === 'k') {
        e.preventDefault();
        setPaletteOpen((prev) => !prev);
      } else if (key === 'n') {
        e.preventDefault();
        setPresetTarget(null);
        setNewSessionOpen(true);
      } else if (key === ',') {
        e.preventDefault();
        window.dispatchEvent(new CustomEvent('tnexus-open-settings'));
      } else if (key === 'b') {
        e.preventDefault();
        setSidebarCollapsed((prev) => !prev);
      } else if (key === 'i') {
        e.preventDefault();
        setInspectorOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    if (!workspace?.primary || !pendingSession) {
      return;
    }
    const timer = window.setTimeout(() => {
      dispatchNewChatSession({ title: pendingSession.title, target: pendingSession.target });
      dispatchChatAction({ action: 'setMode', mode: pendingSession.mode });
      setPendingSession(null);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [workspace?.primary, pendingSession]);

  const prevPendingRef = useRef(0);
  const prevBusyRef = useRef(false);

  useEffect(() => {
    const tabs = snapshot?.tabs ?? [];
    const pendingCount = tabs.reduce(
      (sum, t) =>
        sum +
        t.messages.reduce(
          (acc, m) => acc + (m.approvals?.filter((a) => !a.decision).length ?? 0),
          0
        ),
      0
    );
    const anyBusy = tabs.some((t) => t.busy);
    if (pendingCount > 0) {
      document.title = `(${pendingCount} 待审核) T-Nexus AI`;
    } else if (anyBusy) {
      document.title = '● 运行中 · T-Nexus AI';
    } else {
      document.title = 'T-Nexus AI';
    }
    if (
      document.hidden &&
      typeof Notification !== 'undefined' &&
      Notification.permission === 'granted'
    ) {
      if (pendingCount > prevPendingRef.current) {
        const n = new Notification('T-Nexus AI · 需要审核', {
          body: `有 ${pendingCount} 项操作等待你的确认`,
        });
        n.onclick = () => window.focus();
      } else if (prevBusyRef.current && !anyBusy) {
        const n = new Notification('T-Nexus AI · 任务已完成', {
          body: '后台会话已回复完毕，点击查看结果',
        });
        n.onclick = () => window.focus();
      }
    }
    prevPendingRef.current = pendingCount;
    prevBusyRef.current = anyBusy;
  }, [snapshot?.tabs]);

  const openNewSession = useCallback((preset?: WorkspaceTarget) => {
    setModalIntent('new');
    setPresetTarget(preset ?? null);
    setNewSessionOpen(true);
  }, []);

  const openBindTarget = useCallback(() => {
    setModalIntent('bind');
    setPresetTarget(null);
    setNewSessionOpen(true);
  }, []);

  const confirmNewSession = async (
    target: WorkspaceTarget | null,
    title: string,
    mode: SessionMode
  ) => {
    const wasOpen = Boolean(workspace?.primary || workspace?.workspace_file);
    const nextState = target ? await openWorkspace(target.path) : await closeWorkspace();
    setWorkspace(nextState);
    setNewSessionOpen(false);
    setPresetTarget(null);
    if (target) {
      void getTargets().then((res) => setTargets(res.targets));
      postToHost('index/status');
    }
    const bound: SessionTarget | undefined = target
      ? { kind: target.kind, name: target.name, path: target.path }
      : undefined;
    if (modalIntent === 'bind') {
      dispatchChatAction({ action: 'bindTarget', target: bound });
      toast.push(
        target ? `已将当前会话绑定到「${target.name}」` : '已解除绑定，当前会话为纯对话',
        'success'
      );
      return;
    }
    if (target && !wasOpen) {
      setPendingSession({ title, mode, target: bound as SessionTarget });
    } else {
      dispatchNewChatSession({ title, target: bound });
      dispatchChatAction({ action: 'setMode', mode });
    }
    toast.push(
      target ? `已在新会话中切换到「${target.name}」` : '已创建未绑定会话（纯对话）',
      'success'
    );
  };

  const addFolderToWorkspace = useCallback(async () => {
    const picked = await pickNativeDialog('folder', '选择要添加到工作区的文件夹');
    if (picked.cancelled || !picked.path) {
      return;
    }
    try {
      const next = await addWorkspaceFolder(picked.path);
      setWorkspace(next);
      toast.push(`已添加「${picked.path.split('/').pop()}」到工作区`, 'success');
      postToHost('index/status');
    } catch (err: unknown) {
      toast.push(err instanceof Error ? err.message : String(err), 'error');
    }
  }, [toast]);

  const startUnboundSession = useCallback(() => {
    void closeWorkspace()
      .then((empty) => {
        setWorkspace(empty);
        dispatchNewChatSession({ target: undefined });
        dispatchChatAction({ action: 'setMode', mode: 'agent' });
        toast.push('已创建未绑定会话（纯对话）', 'success');
      })
      .catch((err: unknown) =>
        toast.push(err instanceof Error ? err.message : String(err), 'error')
      );
  }, [toast]);

  const handleSessionTargetChange = useCallback(
    (target: SessionTarget | undefined) => {
      if (!target?.path) {
        if (workspace?.primary || workspace?.workspace_file) {
          void closeWorkspace().then((empty) => setWorkspace(empty));
        }
        return;
      }
      const currentPath = workspace?.workspace_file ?? workspace?.primary ?? '';
      if (currentPath === target.path) {
        return;
      }
      void openWorkspace(target.path).then((nextState) => setWorkspace(nextState));
    },
    [workspace?.primary, workspace?.workspace_file]
  );

  const selectUnifiedSession = useCallback((item: UnifiedSession) => {
    if (item.isOpenTab) {
      dispatchChatAction({ action: 'selectTab', id: item.id });
    } else {
      dispatchChatAction({ action: 'loadSession', id: item.id });
    }
  }, []);

  const openEditor = useCallback(
    (path?: string) => {
      void openInExternalEditor(path)
        .then(() => toast.push('已在本地编辑器中打开', 'success'))
        .catch((err: unknown) =>
          toast.push(err instanceof Error ? err.message : String(err), 'error')
        );
    },
    [toast]
  );

  const handleRemoveTarget = useCallback(
    (target: WorkspaceTarget) => {
      void removeTarget(target.path)
        .then((res) => {
          setTargets(res.targets);
          toast.push(`已从列表移除「${target.name}」`, 'info');
        })
        .catch((err: unknown) =>
          toast.push(err instanceof Error ? err.message : String(err), 'error')
        );
    },
    [toast]
  );

  const toggleTheme = useCallback(() => {
    const nextTheme: ThemeMode = resolvedTheme === 'dark' ? 'light' : 'dark';
    if (!settings) {
      document.documentElement.setAttribute('data-theme', nextTheme);
      return;
    }
    const updated: WebSettings = { ...settings, theme: nextTheme };
    setSettings(updated);
    void saveSettings(updated);
  }, [resolvedTheme, settings]);

  return {
    hydrated,
    workspace,
    targets,
    settings,
    setSettings,
    snapshot,
    setSnapshot,
    resolvedTheme,
    sidebarCollapsed,
    setSidebarCollapsed,
    inspectorOpen,
    setInspectorOpen,
    newSessionOpen,
    setNewSessionOpen,
    modalIntent,
    presetTarget,
    paletteOpen,
    setPaletteOpen,
    activeDiff,
    setActiveDiff,
    toast,
    openNewSession,
    openBindTarget,
    confirmNewSession,
    startUnboundSession,
    addFolderToWorkspace,
    handleRemoveTarget,
    handleSessionTargetChange,
    selectUnifiedSession,
    openEditor,
    toggleTheme,
  };
}
