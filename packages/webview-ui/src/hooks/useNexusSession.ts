import { useEffect, useRef, useState } from 'react';
import { postToExtension } from '../services/vscode';
import { ChatMessage, SessionMode } from '../types';
import {
  applyAgentPayload,
  applyChatChunk,
  formatIndexStatus,
  markCheckpointRestored,
} from './sessionEvents';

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
        setMessages((prev) => markCheckpointRestored(prev, msg.payload.checkpointId as string));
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

  const cancelActiveRequest = () => {
    const requestId = activeReqIdRef.current;
    if (!requestId) {
      return;
    }
    postToExtension('request/cancel', { requestId });
  };

  const sendPrompt = (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || busy) {
      return;
    }

    const requestId = `req-${Date.now()}`;
    const nextHistory = [
      ...messages,
      { id: `user-${Date.now()}`, role: 'user' as const, content: trimmed },
    ];
    setMessages([...nextHistory, createAssistantMessage(requestId)]);
    setBusy(true);
    activeReqIdRef.current = requestId;

    dispatchPrompt(mode, sessionIdRef.current, requestId, nextHistory, useCodebase);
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
    cancelActiveRequest,
    sendPrompt,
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
  useCodebaseContext: boolean
): void {
  const serialized = history
    .filter((m) => !(m.role === 'assistant' && !m.content.trim() && m.error))
    .map((m) => ({ role: m.role, content: m.content }));
  if (mode === 'agent') {
    postToExtension('agent/run', { sessionId, requestId, messages: serialized });
  } else {
    postToExtension('chat/send', {
      sessionId,
      requestId,
      messages: serialized,
      useCodebaseContext,
    });
  }
}
