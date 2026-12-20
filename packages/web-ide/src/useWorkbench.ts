import { useCallback, useEffect, useRef, useState } from 'react';
import type { ChatStateSnapshot, SessionMode, SessionTarget } from '@chat/types';
import {
  closeWorkspace,
  getSettings,
  getTargets,
  getWorkspace,
  openInExternalEditor,
  openWorkspace,
  removeTarget,
  saveSettings,
  ThemeMode,
  WebSettings,
  WorkspaceState,
  WorkspaceTarget,
} from './api';
import { dispatchChatAction, dispatchNewChatSession } from './chatActions';
import type { FileDiffData } from './DiffModal';
import { connectHostBridge } from './hostBridge';
import type { UnifiedSession } from './Sidebar';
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
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [newSessionOpen, setNewSessionOpen] = useState(false);
  const [modalIntent, setModalIntent] = useState<'new' | 'bind'>('new');
  const [presetTarget, setPresetTarget] = useState<WorkspaceTarget | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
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

  const refreshData = useCallback(() => {
    void Promise.all([getWorkspace(), getTargets(), getSettings()])
      .then(([ws, tgt, cfg]) => {
        setWorkspace(ws);
        setTargets(tgt.targets);
        setSettings(cfg);
      })
      .catch(() => undefined)
      .finally(() => setHydrated(true));
  }, []);

  useEffect(() => connectHostBridge(), []);
  useEffect(() => {
    refreshData();
  }, [refreshData]);

  useEffect(() => {
    const onSettings = () => setSettingsOpen(true);
    const onDiff = (e: Event) => {
      const detail = (e as CustomEvent<FileDiffData>).detail;
      if (detail?.filePath) {
        setActiveDiff(detail);
      }
    };
    window.addEventListener('tnexus-open-settings', onSettings);
    window.addEventListener('tnexus-open-diff', onDiff);
    return () => {
      window.removeEventListener('tnexus-open-settings', onSettings);
      window.removeEventListener('tnexus-open-diff', onDiff);
    };
  }, []);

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
        setSettingsOpen(true);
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

  const confirmNewSession = async (target: WorkspaceTarget, title: string, mode: SessionMode) => {
    const nextState = await openWorkspace(target.path);
    const wasOpen = Boolean(workspace?.primary);
    setWorkspace(nextState);
    setNewSessionOpen(false);
    setPresetTarget(null);
    void getTargets().then((res) => setTargets(res.targets));
    const bound: SessionTarget = { kind: target.kind, name: target.name, path: target.path };
    if (modalIntent === 'bind') {
      dispatchChatAction({ action: 'bindTarget', target: bound });
      toast.push(`已将当前会话绑定到「${target.name}」`, 'success');
      return;
    }
    const payload: PendingSession = { title, mode, target: bound };
    if (wasOpen) {
      dispatchNewChatSession({ title, target: payload.target });
      dispatchChatAction({ action: 'setMode', mode });
    } else {
      setPendingSession(payload);
    }
    toast.push(`已在新会话中切换到「${target.name}」`, 'success');
  };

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
    settingsOpen,
    setSettingsOpen,
    paletteOpen,
    setPaletteOpen,
    activeDiff,
    setActiveDiff,
    toast,
    openNewSession,
    openBindTarget,
    confirmNewSession,
    handleRemoveTarget,
    handleSessionTargetChange,
    selectUnifiedSession,
    openEditor,
    toggleTheme,
  };
}

function resolveTheme(mode?: ThemeMode): 'dark' | 'light' {
  if (mode === 'light' || mode === 'dark') {
    return mode;
  }
  if (!mode) {
    try {
      const cached = localStorage.getItem('tnexus-theme');
      if (cached === 'light' || cached === 'dark') {
        return cached;
      }
    } catch {
      // ignore storage errors
    }
  }
  return window.matchMedia?.('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
}
