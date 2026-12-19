import { useEffect, useRef, useState } from 'react';
import { postToExtension } from '../services/vscode';
import {
  ChatMessage,
  ContextAttachment,
  SavedSession,
  SavedSessionSummary,
  SessionMode,
} from '../types';
import {
  applyAgentPayload,
  applyChatChunk,
  formatIndexStatus,
  markCheckpointRestored,
} from './sessionEvents';

export function useNexusSession() {
  const [sessionId, setSessionId] = useState(() => `session-${Date.now()}`);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<SessionMode>('agent');
  const [useCodebase, setUseCodebase] = useState(true);
  const [indexing, setIndexing] = useState(false);
  const [indexLabel, setIndexLabel] = useState('');
  const [attachments, setAttachments] = useState<ContextAttachment[]>([]);
  const [fileSuggestions, setFileSuggestions] = useState<string[]>([]);
  const [sessions, setSessions] = useState<SavedSessionSummary[]>([]);
  const [historyOpen, setHistoryOpen] = useState(false);

  const activeReqIdRef = useRef<string | null>(null);

  useEffect(() => {
    postToExtension('sessions/list');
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
    };
    const onMessage = (event: MessageEvent) => {
      if (event.data?.type) {
        routeExtensionMessage(event.data, setters);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  useEffect(() => {
    if (busy || messages.length === 0) {
      return;
    }
    const title = messages.find((m) => m.role === 'user')?.content.slice(0, 48) ?? 'Untitled chat';
    const session: SavedSession = { id: sessionId, title, mode, updatedAt: Date.now(), messages };
    postToExtension('sessions/save', { session });
  }, [busy, messages, mode, sessionId]);

  const actions = createSessionActions({
    indexing,
    busy,
    mode,
    sessionId,
    messages,
    attachments,
    useCodebase,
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
    indexing,
    indexLabel,
    attachments,
    fileSuggestions,
    sessions,
    historyOpen,
    setHistoryOpen,
    ...actions,
  };
}

interface RouterSetters {
  activeReqIdRef: React.MutableRefObject<string | null>;
  setIndexing: React.Dispatch<React.SetStateAction<boolean>>;
  setIndexLabel: React.Dispatch<React.SetStateAction<string>>;
  setMessages: React.Dispatch<React.SetStateAction<ChatMessage[]>>;
  setBusy: React.Dispatch<React.SetStateAction<boolean>>;
  setAttachments: React.Dispatch<React.SetStateAction<ContextAttachment[]>>;
  setFileSuggestions: React.Dispatch<React.SetStateAction<string[]>>;
  setSessions: React.Dispatch<React.SetStateAction<SavedSessionSummary[]>>;
  setSessionId: React.Dispatch<React.SetStateAction<string>>;
  setMode: React.Dispatch<React.SetStateAction<SessionMode>>;
  setHistoryOpen: React.Dispatch<React.SetStateAction<boolean>>;
}

function routeExtensionMessage(
  msg: { type: string; payload: Record<string, unknown> },
  s: RouterSetters
): void {
  if (msg.type === 'index/status') {
    s.setIndexing(false);
    s.setIndexLabel(formatIndexStatus(msg.payload));
  } else if (msg.type === 'checkpoint/restored') {
    s.setMessages((prev) => markCheckpointRestored(prev, msg.payload.checkpointId as string));
  } else if (msg.type === 'chat/chunk') {
    applyChatChunk(msg.payload as never, s.activeReqIdRef, s.setMessages, s.setBusy);
  } else if (msg.type === 'agent/event') {
    applyAgentPayload(msg.payload as never, s.activeReqIdRef, s.setMessages, s.setBusy);
  } else if (msg.type === 'context/addSnippet') {
    const snip = msg.payload as unknown as ContextAttachment;
    s.setAttachments((prev) => [...prev, snip]);
  } else if (msg.type === 'context/filesResult') {
    s.setFileSuggestions((msg.payload.files as string[]) || []);
  } else if (msg.type === 'sessions/listResult') {
    s.setSessions((msg.payload.sessions as SavedSessionSummary[]) || []);
  } else if (msg.type === 'sessions/loaded') {
    const loaded = msg.payload.session as SavedSession;
    s.setSessionId(loaded.id);
    s.setMode(loaded.mode);
    s.setMessages(loaded.messages);
    s.setBusy(false);
    s.activeReqIdRef.current = null;
    s.setHistoryOpen(false);
  }
}

interface ActionDeps {
  indexing: boolean;
  busy: boolean;
  mode: SessionMode;
  sessionId: string;
  messages: ChatMessage[];
  attachments: ContextAttachment[];
  useCodebase: boolean;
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
    cancelActiveRequest: () => {
      const requestId = d.activeReqIdRef.current;
      if (requestId) {
        postToExtension('request/cancel', { requestId });
      }
    },
    addFileAttachment: (filePath: string) => {
      const kind = filePath === 'diagnostics' ? 'diagnostics' : 'file';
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
        d.useCodebase
      );
    },
  };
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
  useCodebaseContext: boolean
): void {
  const serialized = history
    .filter((m) => !(m.role === 'assistant' && !m.content.trim() && m.error))
    .map((m) => ({ role: m.role, content: m.content }));
  if (mode === 'agent') {
    postToExtension('agent/run', { sessionId, requestId, messages: serialized, attachments });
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
