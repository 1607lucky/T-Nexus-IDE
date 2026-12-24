import React, { useEffect, useRef, useState } from 'react';
import { UiLanguage } from '../i18n';
import { createMessageId, createSessionId } from '../ids';
import { postToHost } from '../services/host';
import {
  ChatMessage,
  ContextAttachment,
  OpenChatTab,
  PermissionMode,
  SavedSessionSummary,
  QueuedPrompt,
  SessionMode,
  SessionTarget,
  SlashCommandItem,
} from '../types';
import { createSessionActions, serializeHistory } from './sessionActions';
import { finalizeInterruptedMessage } from './finalizeMessage';
import { RouterSetters } from './sessionEvents';
import { useBestOfN } from './useBestOfN';
import { useChatTabs } from './useChatTabs';
import { useHostSync } from './useHostRouter';
import {
  useAutoCompact,
  useActiveReconcile,
  useAutoSaveSession,
  usePersistTabs,
  useStreamWatchdog,
} from './sessionPersist';

function useSessionState() {
  const [sessionId, setSessionId] = useState(createSessionId);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<SessionMode>('agent');
  const [useCodebase, setUseCodebase] = useState(true);
  const [defaultPermission, setDefaultPermission] = useState<PermissionMode>('ask');
  const [sessionPermission, setSessionPermission] = useState<PermissionMode | undefined>(undefined);
  const permissionMode = sessionPermission ?? defaultPermission;
  const autoRun = permissionMode !== 'ask';
  const [maxMode, setMaxMode] = useState(false);
  const [reasoning, setReasoning] = useState('medium');
  const [customPrompt, setCustomPrompt] = useState('');
  const [pinnedSkill, setPinnedSkill] = useState('');
  const [indexing, setIndexing] = useState(false);
  const [indexLabel, setIndexLabel] = useState('');
  const [attachments, setAttachments] = useState<ContextAttachment[]>([]);
  const [fileSuggestions, setFileSuggestions] = useState<string[]>([]);
  const [slashCommands, setSlashCommands] = useState<SlashCommandItem[]>([]);
  const [sessions, setSessions] = useState<SavedSessionSummary[]>([]);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [activeModel, setActiveModel] = useState('mock');
  const [models, setModels] = useState<string[]>([]);
  const [language, setLanguage] = useState<UiLanguage>('zh-CN');
  const [contextWindow, setContextWindow] = useState<number | null>(null);
  const [target, setTarget] = useState<SessionTarget | undefined>(undefined);
  const [tabsReady, setTabsReady] = useState(false);
  const [tabs, setTabs] = useState<OpenChatTab[]>(() => [
    { id: sessionId, title: 'New Chat', mode: 'agent', messages: [], attachments: [] },
  ]);
  const activeReqIdRef = useRef<string | null>(null);
  const lastSeqRef = useRef<Record<string, number>>({});
  const resyncRef = useRef<() => void>(() => undefined);
  const reconcileRef = useRef<(id: string, active: boolean) => void>(() => undefined);

  const setters: RouterSetters = {
    activeReqIdRef,
    lastSeqRef,
    requestResync: () => resyncRef.current(),
    reconcileActive: (id, active) => reconcileRef.current(id, active),
    setIndexing,
    setIndexLabel,
    setMessages,
    setBusy,
    setAttachments,
    setFileSuggestions,
    setSessions,
    setSessionId,
    setMode,
    setHistoryOpen,
    setActiveModel,
    setModels,
    setLanguage,
    setSlashCommands,
    setContextWindow,
    setTabs,
    setTabsReady,
    setTarget,
    setDefaultPermission,
    setSessionPermission,
  };
  return {
    state: {
      sessionId,
      messages,
      busy,
      mode,
      setMode,
      useCodebase,
      setUseCodebase,
      autoRun,
      permissionMode,
      sessionPermission,
      setSessionPermission,
      maxMode,
      setMaxMode,
      reasoning,
      setReasoning,
      customPrompt,
      setCustomPrompt,
      pinnedSkill,
      setPinnedSkill,
      indexing,
      indexLabel,
      attachments,
      fileSuggestions,
      slashCommands,
      sessions,
      historyOpen,
      setHistoryOpen,
      activeModel,
      models,
      language,
      contextWindow,
      target,
      tabsReady,
      tabs,
      lastSeqRef,
      resyncRef,
      reconcileRef,
      activeReqIdRef,
    },
    setters,
  };
}

export function useNexusSession() {
  const { state, setters } = useSessionState();
  useHostSync(setters);
  useAutoSaveSession(
    state.sessionId,
    state.mode,
    state.busy,
    state.messages,
    state.target,
    state.sessionPermission
  );
  usePersistTabs(state.tabs, state.sessionId, state.tabsReady);
  useAutoCompact(state.busy, state.messages, () => {
    postToHost('chat/compact', { messages: serializeHistory(state.messages) });
  });

  const actions = createSessionActions({
    ...setters,
    indexing: state.indexing,
    busy: state.busy,
    mode: state.mode,
    sessionId: state.sessionId,
    targetPath: state.target?.path,
    messages: state.messages,
    attachments: state.attachments,
    autoRun: state.autoRun,
    permissionMode: state.permissionMode,
    maxMode: state.maxMode,
    reasoning: state.reasoning,
    customPrompt: state.customPrompt,
    pinnedSkill: state.pinnedSkill,
  });
  useStreamWatchdog(state.busy, state.messages, actions.cancelActiveRequest);
  useActiveReconcile(state.busy, state.activeReqIdRef.current, state.tabs, (id) =>
    postToHost('session/isActive', { requestId: id })
  );
  state.resyncRef.current = () => {
    state.lastSeqRef.current = {};
    postToHost('tabs/load');
  };
  state.reconcileRef.current = (requestId: string, active: boolean) => {
    if (!requestId || active) {
      return;
    }
    const finishedAt = Date.now();
    const errText = '后台任务已意外结束，回复可能不完整，可点击重试。';
    const finalize = (m: (typeof state.messages)[number]) =>
      m.id === requestId && m.streaming ? finalizeInterruptedMessage(m, finishedAt, errText) : m;
    if (state.activeReqIdRef.current === requestId) {
      setters.setBusy(false);
      state.activeReqIdRef.current = null;
      setters.setMessages((prev) => prev.map(finalize));
    }
    setters.setTabs((prev) =>
      prev.map((tab) => {
        const hit =
          tab.activeRequestId === requestId ||
          tab.messages.some((m) => m.id === requestId && m.streaming);
        if (!hit) {
          return tab;
        }
        return {
          ...tab,
          busy: false,
          activeRequestId: null,
          messages: tab.messages.map(finalize),
        };
      })
    );
  };
  const sendRef = useRef(actions.sendPrompt);
  sendRef.current = actions.sendPrompt;
  const pendingSide = useRef<{ body: string; preview: string } | null>(null);
  const sideRef = useRef<(text: string) => void>(() => undefined);
  const queue = usePromptQueue({
    busy: state.busy,
    attachments: state.attachments,
    mode: state.mode,
    sendPrompt: actions.sendPrompt,
    steerPrompt: actions.steerPrompt,
    startSideChat: (text) => sideRef.current(text),
    setAttachments: setters.setAttachments,
  });
  const tabMgr = useChatTabs({
    ...setters,
    tabs: state.tabs,
    sessionId: state.sessionId,
    mode: state.mode,
    messages: state.messages,
    attachments: state.attachments,
    target: state.target,
    sessionPermission: state.sessionPermission,
    setSessionPermission: state.setSessionPermission,
    busy: state.busy,
    clearQueue: queue.clearQueue,
  });
  sideRef.current = (text: string) => {
    const body = text.replace(/^\/(side|btw)\s*/i, '').trim();
    if (!body) {
      return;
    }
    const preview = state.messages
      .map((m) => `${m.role}: ${m.content}`)
      .join('\n')
      .slice(0, 4000);
    const attachment = {
      id: createMessageId(),
      kind: 'pastChat' as const,
      filePath: 'past:parent',
      content: preview || 'Parent chat is empty.',
    };
    if (state.messages.length === 0 && !state.busy) {
      sendRef.current(body, [attachment]);
      return;
    }
    pendingSide.current = { body, preview: attachment.content };
    tabMgr.openNewTab();
  };
  useEffect(() => {
    const pending = pendingSide.current;
    if (!pending || state.busy || state.messages.length > 0) {
      return;
    }
    pendingSide.current = null;
    sendRef.current(pending.body, [
      {
        id: createMessageId(),
        kind: 'pastChat',
        filePath: 'past:parent',
        content: pending.preview,
      },
    ]);
  }, [state.busy, state.messages.length, state.sessionId]);
  useChatUiCommands(tabMgr, state.sessionId, actions.cancelActiveRequest);
  useBestOfN(actions.sendPrompt, tabMgr.openNewTab);

  return {
    ...state,
    ...queue,
    ...tabMgr,
    ...actions,
    selectModel: (model: string) => {
      setters.setActiveModel(model);
      postToHost('config/setModel', { model });
    },
    setAutoRun: (next: boolean) => state.setSessionPermission(next ? 'auto' : 'ask'),
    selectPermissionMode: (mode: PermissionMode) => state.setSessionPermission(mode),
    bindTarget: (nextTarget: SessionTarget | undefined) => {
      setters.setTarget(nextTarget);
      setters.setTabs((prev) =>
        prev.map((t) => (t.id === state.sessionId ? { ...t, target: nextTarget } : t))
      );
    },
    renameTab: (id: string, title: string) => {
      setters.setTabs((prev) => prev.map((t) => (t.id === id ? { ...t, title } : t)));
    },
    sendPrompt: queue.sendOrQueue,
    startNewSession: tabMgr.openNewTab,
  };
}

function useChatUiCommands(
  tabMgr: {
    stepTab: (dir: number) => void;
    closeTab: (id: string) => void;
  },
  sessionId: string,
  cancel: () => void
): void {
  const tabRef = useRef(tabMgr);
  tabRef.current = tabMgr;
  const idRef = useRef(sessionId);
  idRef.current = sessionId;
  const cancelRef = useRef(cancel);
  cancelRef.current = cancel;
  useEffect(() => {
    const onUi = (event: Event) => {
      const type = (event as CustomEvent<string>).detail;
      if (type === 'ui/openModeMenu') {
        window.dispatchEvent(new Event('tnexus-mode-menu'));
      } else if (type === 'ui/prevTab') {
        tabRef.current.stepTab(-1);
      } else if (type === 'ui/nextTab') {
        tabRef.current.stepTab(1);
      } else if (type === 'ui/closeTab') {
        tabRef.current.closeTab(idRef.current);
      } else if (type === 'ui/cancel') {
        cancelRef.current();
      }
    };
    window.addEventListener('tnexus-ui', onUi);
    return () => window.removeEventListener('tnexus-ui', onUi);
  }, []);
}

function usePromptQueue(opts: {
  busy: boolean;
  attachments: ContextAttachment[];
  mode: SessionMode;
  sendPrompt: (text: string, attachments?: ContextAttachment[]) => void;
  steerPrompt: (text: string) => void;
  startSideChat?: (text: string) => void;
  setAttachments: React.Dispatch<React.SetStateAction<ContextAttachment[]>>;
}) {
  const [queuedPrompts, setQueuedPrompts] = useState<QueuedPrompt[]>([]);
  const sendRef = useRef(opts.sendPrompt);
  sendRef.current = opts.sendPrompt;

  useEffect(() => {
    if (!opts.busy && queuedPrompts.length > 0) {
      const [next, ...rest] = queuedPrompts;
      setQueuedPrompts(rest);
      sendRef.current(next.text, next.attachments);
    }
  }, [opts.busy, queuedPrompts]);

  return {
    queuedPrompts,
    sendOrQueue: (text: string, extra?: { steer?: boolean }) => {
      const trimmed = text.trim();
      const side = /^\/(side|btw)\b/i.test(trimmed);
      if (side) {
        opts.startSideChat?.(trimmed);
        return;
      }
      if (opts.busy && extra?.steer) {
        opts.steerPrompt(trimmed);
        return;
      }
      if (opts.busy) {
        if (trimmed) {
          setQueuedPrompts((prev) => [
            ...prev,
            { text: trimmed, attachments: [...opts.attachments], mode: opts.mode },
          ]);
          opts.setAttachments([]);
        }
        return;
      }
      sendRef.current(text);
    },
    removeQueuedPrompt: (index: number) =>
      setQueuedPrompts((prev) => prev.filter((_, idx) => idx !== index)),
    editQueuedPrompt: (index: number, text: string) =>
      setQueuedPrompts((prev) =>
        prev.map((item, idx) => (idx === index ? { ...item, text } : item))
      ),
    moveQueuedPrompt: (from: number, to: number) =>
      setQueuedPrompts((prev) => {
        if (from === to || from < 0 || to < 0 || from >= prev.length || to >= prev.length) {
          return prev;
        }
        const next = [...prev];
        const [item] = next.splice(from, 1);
        next.splice(to, 0, item);
        return next;
      }),
    clearQueue: () => setQueuedPrompts([]),
  };
}
