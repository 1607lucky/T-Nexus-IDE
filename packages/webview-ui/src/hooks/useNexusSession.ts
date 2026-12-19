import { useEffect, useRef, useState } from 'react';
import { postToExtension } from '../services/vscode';
import {
  ChatMessage,
  ContextAttachment,
  SavedSession,
  SavedSessionSummary,
  SessionMode,
  SlashCommandItem,
} from '../types';
import { routeExtensionMessage, RouterSetters } from './sessionEvents';

export function useNexusSession() {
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

  const activeReqIdRef = useRef<string | null>(null);

  useExtensionSync({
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
    setSlashCommands,
  });

  useAutoSaveSession(sessionId, mode, busy, messages);

  const actions = createSessionActions({
    indexing,
    busy,
    mode,
    sessionId,
    messages,
    attachments,
    useCodebase,
    autoRun,
    activeReqIdRef,
    setIndexing,
    setIndexLabel,
    setMessages,
    setBusy,
    setAttachments,
    setSessionId,
    setHistoryOpen,
  });

  return {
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
    selectModel: (model: string) => {
      setActiveModel(model);
      postToExtension('config/setModel', { model });
    },
    ...actions,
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

interface ActionDeps {
  indexing: boolean;
  busy: boolean;
  mode: SessionMode;
  sessionId: string;
  messages: ChatMessage[];
  attachments: ContextAttachment[];
  useCodebase: boolean;
  autoRun: boolean;
  activeReqIdRef: React.MutableRefObject<string | null>;
  setIndexing: React.Dispatch<React.SetStateAction<boolean>>;
  setIndexLabel: React.Dispatch<React.SetStateAction<string>>;
  setMessages: React.Dispatch<React.SetStateAction<ChatMessage[]>>;
  setBusy: React.Dispatch<React.SetStateAction<boolean>>;
  setAttachments: React.Dispatch<React.SetStateAction<ContextAttachment[]>>;
  setSessionId: React.Dispatch<React.SetStateAction<string>>;
  setHistoryOpen: React.Dispatch<React.SetStateAction<boolean>>;
}

function createSessionActions(d: ActionDeps) {
  return {
    triggerReindex: () => {
      if (d.indexing) {
        return;
      }
      d.setIndexing(true);
      d.setIndexLabel('Indexing...');
      postToExtension('index/build');
    },
    restoreCheckpoint: (checkpointId: string) => {
      postToExtension('checkpoint/restore', { checkpointId });
    },
    resolveApproval: (approvalId: string, approved: boolean) => {
      postToExtension('agent/approve', { approvalId, approved });
      d.setMessages((prev) => markApprovalDecision(prev, approvalId, approved));
    },
    cancelActiveRequest: () => {
      const requestId = d.activeReqIdRef.current;
      if (requestId) {
        postToExtension('request/cancel', { requestId });
      }
    },
    addFileAttachment: (filePath: string) => {
      const kind = filePath === 'diagnostics' ? 'diagnostics' : filePath === 'git' ? 'git' : 'file';
      d.setAttachments((prev) =>
        prev.some((a) => a.kind === kind && a.filePath === filePath)
          ? prev
          : [...prev, { id: `${kind}-${Date.now()}-${filePath}`, kind, filePath }]
      );
    },
    removeAttachment: (id: string) => {
      d.setAttachments((prev) => prev.filter((a) => a.id !== id));
    },
    startNewSession: () => {
      if (d.activeReqIdRef.current) {
        postToExtension('request/cancel', { requestId: d.activeReqIdRef.current });
      }
      d.setSessionId(`session-${Date.now()}`);
      d.setMessages([]);
      d.setAttachments([]);
      d.setBusy(false);
      d.activeReqIdRef.current = null;
      d.setHistoryOpen(false);
    },
    loadSession: (id: string) => postToExtension('sessions/load', { sessionId: id }),
    deleteSession: (id: string) => postToExtension('sessions/delete', { sessionId: id }),
    sendPrompt: (text: string) => {
      const trimmed = text.trim();
      if (!trimmed || d.busy) {
        return;
      }
      const requestId = `req-${Date.now()}`;
      const currentAttachments = [...d.attachments];
      const nextHistory: ChatMessage[] = [
        ...d.messages,
        {
          id: `user-${Date.now()}`,
          role: 'user',
          content: trimmed,
          attachments: currentAttachments,
        },
      ];
      d.setMessages([...nextHistory, createAssistantMessage(requestId)]);
      d.setAttachments([]);
      d.setBusy(true);
      d.activeReqIdRef.current = requestId;
      dispatchPrompt(
        d.mode,
        d.sessionId,
        requestId,
        nextHistory,
        currentAttachments,
        d.useCodebase,
        d.autoRun
      );
    },
  };
}

function markApprovalDecision(
  messages: ChatMessage[],
  approvalId: string,
  approved: boolean
): ChatMessage[] {
  const decision = approved ? 'approved' : 'rejected';
  return messages.map((m) => ({
    ...m,
    approvals: m.approvals?.map((a) => (a.approvalId === approvalId ? { ...a, decision } : a)),
  }));
}

function createAssistantMessage(requestId: string): ChatMessage {
  return {
    id: requestId,
    role: 'assistant',
    content: '',
    streaming: true,
    tools: [],
    checkpoints: [],
  };
}

function dispatchPrompt(
  mode: SessionMode,
  sessionId: string,
  requestId: string,
  history: ChatMessage[],
  attachments: ContextAttachment[],
  useCodebaseContext: boolean,
  autoRun: boolean
): void {
  const serialized = history
    .filter((m) => !(m.role === 'assistant' && !m.content.trim() && m.error))
    .map((m) => ({ role: m.role, content: m.content }));
  if (mode === 'agent' || mode === 'plan') {
    postToExtension('agent/run', {
      sessionId,
      requestId,
      messages: serialized,
      attachments,
      planOnly: mode === 'plan',
      autoRun,
    });
  } else {
    postToExtension('chat/send', {
      sessionId,
      requestId,
      messages: serialized,
      attachments,
      useCodebaseContext,
    });
  }
}
