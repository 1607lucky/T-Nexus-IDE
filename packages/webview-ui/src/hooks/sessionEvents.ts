import React from 'react';
import type {
  AgentEvent,
  AgentEventKind,
  ChatChunkEvent,
  IndexStats,
} from '@t-nexus/shared-protocol';
import { ChatMessage } from '../types';

export type IndexStatusPayload = Partial<IndexStats> & { error?: string };

export function formatIndexStatus(payload: IndexStatusPayload): string {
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
  payload: ChatChunkEvent,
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
  payload: AgentEvent,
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

function applyToolResult(msg: ChatMessage, output: string, success: boolean): ChatMessage {
  const list = [...(msg.tools || [])];
  if (list.length > 0) {
    list[list.length - 1] = { ...list[list.length - 1], output, success };
  }
  return { ...msg, tools: list };
}

function applyAgentEvent(msg: ChatMessage, ev: AgentEventKind): ChatMessage {
  switch (ev.kind) {
    case 'tool_call':
      return {
        ...msg,
        tools: [...(msg.tools || []), { toolName: ev.tool_name, arguments: ev.arguments }],
      };
    case 'tool_result':
      return applyToolResult(msg, ev.output, ev.success);
    case 'checkpoint_created':
      return {
        ...msg,
        checkpoints: [
          ...(msg.checkpoints || []),
          {
            checkpointId: ev.checkpoint_id,
            summary: ev.summary,
            filePath: ev.file_path,
          },
        ],
      };
    case 'reasoning_delta':
      return { ...msg, reasoning: (msg.reasoning || '') + ev.delta };
    case 'text_delta':
      return { ...msg, content: msg.content + ev.delta };
    case 'error':
      return { ...msg, error: ev.message };
    case 'done':
      return { ...msg, streaming: false };
  }
}
