import { useEffect, useRef, useState } from 'react';
import { postToExtension } from '../services/vscode';
import { ChatMessage, SessionMode } from '../types';

interface ChatChunkPayload {
  request_id: string;
  delta?: string;
  done?: boolean;
  error?: string;
}

export function useNexusSession() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<SessionMode>('agent');
  const [useCodebase, setUseCodebase] = useState(true);
  const [indexing, setIndexing] = useState(false);
  const [indexLabel, setIndexLabel] = useState('');

  const sessionIdRef = useRef(`session-${Date.now()}`);
  const activeReqIdRef = useRef<string | null>(null);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const msg = event.data;
      if (!msg?.type) {
        return;
      }
      if (msg.type === 'index/status') {
        setIndexing(false);
        setIndexLabel(formatIndexStatus(msg.payload));
      } else if (msg.type === 'checkpoint/restored') {
        const restoredId = msg.payload.checkpointId as string;
        setMessages((prev) => markCheckpointRestored(prev, restoredId));
      } else if (msg.type === 'chat/chunk') {
        applyChatChunk(msg.payload, activeReqIdRef, setMessages, setBusy);
      } else if (msg.type === 'agent/event') {
        applyAgentPayload(msg.payload, activeReqIdRef, setMessages, setBusy);
      }
    };

    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  const triggerReindex = () => {
    if (indexing) {
      return;
    }
    setIndexing(true);
    setIndexLabel('Indexing...');
    postToExtension('index/build');
  };

  const restoreCheckpoint = (checkpointId: string) => {
    postToExtension('checkpoint/restore', { checkpointId });
  };

  const sendPrompt = (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || busy) {
      return;
    }

    const userMsg: ChatMessage = { id: `user-${Date.now()}`, role: 'user', content: trimmed };
    const requestId = `req-${Date.now()}`;
    const assistantMsg: ChatMessage = {
      id: requestId,
      role: 'assistant',
      content: '',
      streaming: true,
      tools: [],
      checkpoints: [],
    };

    const nextHistory = [...messages, userMsg];
    setMessages([...nextHistory, assistantMsg]);
    setBusy(true);
    activeReqIdRef.current = requestId;

    const serialized = nextHistory.map((m) => ({ role: m.role, content: m.content }));
    if (mode === 'agent') {
      postToExtension('agent/run', {
        sessionId: sessionIdRef.current,
        requestId,
        messages: serialized,
      });
    } else {
      postToExtension('chat/send', {
        sessionId: sessionIdRef.current,
        requestId,
        messages: serialized,
        useCodebaseContext: useCodebase,
      });
    }
  };

  return {
    messages,
    busy,
    mode,
    setMode,
    useCodebase,
    setUseCodebase,
    indexing,
    indexLabel,
    triggerReindex,
    restoreCheckpoint,
    sendPrompt,
  };
}

function formatIndexStatus(payload: {
  error?: string;
  total_files?: number;
  total_chunks?: number;
  elapsed_ms?: number;
}): string {
  if (payload?.error) {
    return `Index error: ${payload.error}`;
  }
  return `${payload.total_files} files · ${payload.total_chunks} chunks (${payload.elapsed_ms}ms)`;
}

function markCheckpointRestored(messages: ChatMessage[], restoredId: string): ChatMessage[] {
  return messages.map((m) => ({
    ...m,
    checkpoints: m.checkpoints?.map((cp) =>
      cp.checkpointId === restoredId ? { ...cp, restored: true } : cp
    ),
  }));
}

function applyChatChunk(
  payload: ChatChunkPayload,
  activeReqIdRef: React.MutableRefObject<string | null>,
  setMessages: React.Dispatch<React.SetStateAction<ChatMessage[]>>,
  setBusy: React.Dispatch<React.SetStateAction<boolean>>
): void {
  if (payload.request_id !== activeReqIdRef.current) {
    return;
  }
  setMessages((prev) =>
    prev.map((m) =>
      m.id === payload.request_id
        ? {
            ...m,
            content: m.content + (payload.delta || ''),
            streaming: !payload.done,
            error: payload.error || m.error,
          }
        : m
    )
  );
  if (payload.done) {
    setBusy(false);
    activeReqIdRef.current = null;
  }
}

function applyAgentPayload(
  payload: { request_id: string; event: Record<string, unknown> },
  activeReqIdRef: React.MutableRefObject<string | null>,
  setMessages: React.Dispatch<React.SetStateAction<ChatMessage[]>>,
  setBusy: React.Dispatch<React.SetStateAction<boolean>>
): void {
  if (payload.request_id !== activeReqIdRef.current) {
    return;
  }
  setMessages((prev) =>
    prev.map((m) => (m.id === payload.request_id ? applyAgentEvent(m, payload.event) : m))
  );
  if (payload.event.kind === 'done') {
    setBusy(false);
    activeReqIdRef.current = null;
  }
}

function applyAgentEvent(msg: ChatMessage, ev: Record<string, unknown>): ChatMessage {
  switch (ev.kind) {
    case 'tool_call':
      return {
        ...msg,
        tools: [
          ...(msg.tools || []),
          { toolName: String(ev.tool_name || ''), arguments: String(ev.arguments || '') },
        ],
      };
    case 'tool_result': {
      const list = [...(msg.tools || [])];
      if (list.length > 0) {
        list[list.length - 1] = {
          ...list[list.length - 1],
          output: String(ev.output || ''),
          success: Boolean(ev.success),
        };
      }
      return { ...msg, tools: list };
    }
    case 'checkpoint_created':
      return {
        ...msg,
        checkpoints: [
          ...(msg.checkpoints || []),
          { checkpointId: String(ev.checkpoint_id || ''), summary: String(ev.summary || '') },
        ],
      };
    case 'text_delta':
      return { ...msg, content: msg.content + String(ev.delta || '') };
    case 'error':
      return { ...msg, error: String(ev.message || 'Unknown error') };
    case 'done':
      return { ...msg, streaming: false };
    default:
      return msg;
  }
}
