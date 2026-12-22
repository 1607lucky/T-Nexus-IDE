import React from 'react';
import type { ChatChunkEvent } from '@t-nexus/shared-protocol';
import type { ChatMessage, OpenChatTab } from '../types';

function applyChatChunkToList(messages: ChatMessage[], payload: ChatChunkEvent): ChatMessage[] {
  const now = Date.now();
  return messages.map((m) => {
    if (m.id !== payload.request_id) {
      return m;
    }
    const startedAt = m.startedAt ?? now;
    const finishedAt = payload.done ? (m.finishedAt ?? now) : m.finishedAt;
    const durationMs =
      m.durationMs ?? (finishedAt ? Math.max(0, finishedAt - startedAt) : undefined);
    return {
      ...m,
      content: m.content + (payload.delta || ''),
      streaming: !payload.done,
      startedAt,
      finishedAt,
      durationMs,
      lastActivityAt: now,
      error: payload.error || m.error,
      sources: payload.sources?.length ? payload.sources : m.sources,
    };
  });
}

export function applyChatChunk(
  payload: ChatChunkEvent,
  activeReqIdRef: React.MutableRefObject<string | null>,
  setMessages: React.Dispatch<React.SetStateAction<ChatMessage[]>>,
  setBusy: React.Dispatch<React.SetStateAction<boolean>>,
  setTabs: React.Dispatch<React.SetStateAction<OpenChatTab[]>>
): void {
  if (payload.request_id === activeReqIdRef.current) {
    setMessages((prev) => applyChatChunkToList(prev, payload));
    if (payload.done) {
      setBusy(false);
      activeReqIdRef.current = null;
    }
    return;
  }
  setTabs((prev) =>
    prev.map((tab) =>
      tab.activeRequestId === payload.request_id
        ? {
            ...tab,
            messages: applyChatChunkToList(tab.messages, payload),
            busy: !payload.done,
            activeRequestId: payload.done ? null : tab.activeRequestId,
          }
        : tab
    )
  );
}
