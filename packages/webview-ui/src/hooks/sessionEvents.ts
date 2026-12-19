import React from 'react';
import { ChatMessage } from '../types';

export interface ChatChunkPayload {
  request_id: string;
  delta?: string;
  done?: boolean;
  error?: string;
}

export interface AgentEventPayload {
  request_id: string;
  event: Record<string, unknown>;
}

export function formatIndexStatus(payload: {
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

export function markCheckpointRestored(messages: ChatMessage[], restoredId: string): ChatMessage[] {
  return messages.map((m) => ({
    ...m,
    checkpoints: m.checkpoints?.map((cp) =>
      cp.checkpointId === restoredId ? { ...cp, restored: true } : cp
    ),
  }));
}

export function applyChatChunk(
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

export function applyAgentPayload(
  payload: AgentEventPayload,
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

type EventReducer = (msg: ChatMessage, ev: Record<string, unknown>) => ChatMessage;

const AGENT_EVENT_REDUCERS: Record<string, EventReducer> = {
  tool_call: (msg, ev) => ({
    ...msg,
    tools: [
      ...(msg.tools || []),
      { toolName: String(ev.tool_name || ''), arguments: String(ev.arguments || '') },
    ],
  }),
  tool_result: (msg, ev) => {
    const list = [...(msg.tools || [])];
    if (list.length > 0) {
      list[list.length - 1] = {
        ...list[list.length - 1],
        output: String(ev.output || ''),
        success: Boolean(ev.success),
      };
    }
    return { ...msg, tools: list };
  },
  checkpoint_created: (msg, ev) => ({
    ...msg,
    checkpoints: [
      ...(msg.checkpoints || []),
      { checkpointId: String(ev.checkpoint_id || ''), summary: String(ev.summary || '') },
    ],
  }),
  text_delta: (msg, ev) => ({ ...msg, content: msg.content + String(ev.delta || '') }),
  error: (msg, ev) => ({ ...msg, error: String(ev.message || 'Unknown error') }),
  done: (msg) => ({ ...msg, streaming: false }),
};

function applyAgentEvent(msg: ChatMessage, ev: Record<string, unknown>): ChatMessage {
  const reducer = AGENT_EVENT_REDUCERS[String(ev.kind || '')];
  return reducer ? reducer(msg, ev) : msg;
}
