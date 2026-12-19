import { useEffect, useRef, useState } from 'react';
import { UiLanguage } from '../i18n';
import { postToExtension } from '../services/vscode';
import {
  ChatMessage,
  ContextAttachment,
  OpenChatTab,
  SavedSession,
  SavedSessionSummary,
  SessionMode,
  SlashCommandItem,
} from '../types';
import { createSessionActions } from './sessionActions';
import { routeExtensionMessage, RouterSetters } from './sessionEvents';
import { useChatTabs } from './useChatTabs';

function useSessionState() {
  const [sessionId, setSessionId] = useState(() => `session-${Date.now()}`);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<SessionMode>('agent');
  const [useCodebase, setUseCodebase] = useState(true);
  const [autoRun, setAutoRun] = useState(false);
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
  const [tabs, setTabs] = useState<OpenChatTab[]>(() => [
    { id: sessionId, title: 'New Chat', mode: 'agent', messages: [], attachments: [] },
  ]);
  const activeReqIdRef = useRef<string | null>(null);

  const setters: RouterSetters = {
    activeReqIdRef,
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
    setTabs,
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
      setAutoRun,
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
      tabs,
    },
    setters,
  };
}

export function useNexusSession() {
  const { state, setters } = useSessionState();
  useExtensionSync(setters);
  useAutoSaveSession(state.sessionId, state.mode, state.busy, state.messages);

  const actions = createSessionActions({
    ...setters,
    indexing: state.indexing,
    busy: state.busy,
    mode: state.mode,
    sessionId: state.sessionId,
    messages: state.messages,
    attachments: state.attachments,
    useCodebase: state.useCodebase,
    autoRun: state.autoRun,
  });
  const queue = usePromptQueue(state.busy, actions.sendPrompt);
  const tabMgr = useChatTabs({
    ...setters,
    tabs: state.tabs,
    sessionId: state.sessionId,
    mode: state.mode,
    messages: state.messages,
    attachments: state.attachments,
    busy: state.busy,
    clearQueue: queue.clearQueue,
  });

  return {
    ...state,
    ...queue,
    ...tabMgr,
    ...actions,
    selectModel: (model: string) => {
      setters.setActiveModel(model);
      postToExtension('config/setModel', { model });
    },
    sendPrompt: queue.sendOrQueue,
    startNewSession: tabMgr.openNewTab,
  };
}

function usePromptQueue(busy: boolean, sendPrompt: (text: string) => void) {
  const [queuedPrompts, setQueuedPrompts] = useState<string[]>([]);
  const sendRef = useRef(sendPrompt);
  sendRef.current = sendPrompt;

  useEffect(() => {
    if (!busy && queuedPrompts.length > 0) {
      const [next, ...rest] = queuedPrompts;
      setQueuedPrompts(rest);
      sendRef.current(next);
    }
  }, [busy, queuedPrompts]);

  return {
    queuedPrompts,
    sendOrQueue: (text: string) => {
      if (busy) {
        const trimmed = text.trim();
        if (trimmed) {
          setQueuedPrompts((prev) => [...prev, trimmed]);
        }
        return;
      }
      sendRef.current(text);
    },
    removeQueuedPrompt: (index: number) =>
      setQueuedPrompts((prev) => prev.filter((_, idx) => idx !== index)),
    clearQueue: () => setQueuedPrompts([]),
  };
}

function useExtensionSync(setters: RouterSetters): void {
  const settersRef = useRef(setters);
  settersRef.current = setters;
  useEffect(() => {
    postToExtension('sessions/list');
    postToExtension('config/getModels');
    const onMessage = (event: MessageEvent) => {
      if (event.data?.type) {
        routeExtensionMessage(event.data, settersRef.current);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);
}

function useAutoSaveSession(
  sessionId: string,
  mode: SessionMode,
  busy: boolean,
  messages: ChatMessage[]
): void {
  useEffect(() => {
    if (busy || messages.length === 0) {
      return;
    }
    const title = messages.find((m) => m.role === 'user')?.content.slice(0, 48) ?? 'Untitled chat';
    const session: SavedSession = { id: sessionId, title, mode, updatedAt: Date.now(), messages };
    postToExtension('sessions/save', { session });
  }, [busy, messages, mode, sessionId]);
}
