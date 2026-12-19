import React from 'react';
import type {
  AgentEvent,
  AgentEventKind,
  ChatChunkEvent,
  IndexStats,
} from '@t-nexus/shared-protocol';
import { UiLanguage } from '../i18n';
import {
  ChatMessage,
  ContextAttachment,
  OpenChatTab,
  SavedSession,
  SavedSessionSummary,
  SessionMode,
  SlashCommandItem,
} from '../types';

export interface RouterSetters {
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
  setActiveModel: React.Dispatch<React.SetStateAction<string>>;
  setModels: React.Dispatch<React.SetStateAction<string[]>>;
  setLanguage: React.Dispatch<React.SetStateAction<UiLanguage>>;
  setSlashCommands: React.Dispatch<React.SetStateAction<SlashCommandItem[]>>;
  setTabs: React.Dispatch<React.SetStateAction<OpenChatTab[]>>;
}

type MessageHandler = (payload: Record<string, unknown>, s: RouterSetters) => void;

const MESSAGE_HANDLERS: Record<string, MessageHandler> = {
  'index/status': (p, s) => {
    s.setIndexing(false);
    s.setIndexLabel(formatIndexStatus(p));
  },
  'checkpoint/restored': (p, s) => {
    s.setMessages((prev) => markCheckpointRestored(prev, p.checkpointId as string));
  },
  'chat/chunk': (p, s) => {
    applyChatChunk(p as never, s.activeReqIdRef, s.setMessages, s.setBusy, s.setTabs);
  },
  'agent/event': (p, s) => {
    applyAgentPayload(p as never, s.activeReqIdRef, s.setMessages, s.setBusy, s.setTabs);
  },
  'context/addSnippet': (p, s) => {
    s.setAttachments((prev) => [...prev, p as unknown as ContextAttachment]);
  },
  'context/filesResult': (p, s) => {
    s.setFileSuggestions((p.files as string[]) || []);
  },
  'commands/listResult': (p, s) => {
    s.setSlashCommands((p.commands as SlashCommandItem[]) || []);
  },
  'sessions/listResult': (p, s) => {
    s.setSessions((p.sessions as SavedSessionSummary[]) || []);
  },
  'config/models': (p, s) => {
    s.setActiveModel(String(p.activeModel || 'mock'));
    s.setModels((p.models as string[]) || []);
    if (p.language === 'zh-CN' || p.language === 'en') {
      s.setLanguage(p.language);
    }
  },
  'config/language': (p, s) => {
    if (p.language === 'zh-CN' || p.language === 'en') {
      s.setLanguage(p.language);
    }
  },
  'sessions/loaded': (p, s) => {
    const loaded = p.session as SavedSession;
    s.setSessionId(loaded.id);
    s.setMode(loaded.mode);
    s.setMessages(loaded.messages);
    s.setBusy(false);
    s.activeReqIdRef.current = null;
    s.setHistoryOpen(false);
  },
};

export function routeExtensionMessage(
  msg: { type: string; payload: Record<string, unknown> },
  s: RouterSetters
): void {
  MESSAGE_HANDLERS[msg.type]?.(msg.payload, s);
}

export type IndexStatusPayload = Partial<IndexStats> & { error?: string };

export function formatIndexStatus(payload: IndexStatusPayload): string {
  if (payload?.error) {
    return `Index error: ${payload.error}`;
  }
  return `${payload.total_files} files · ${payload.total_chunks} chunks (${payload.elapsed_ms}ms)`;
}

export function formatSessionMarkdown(messages: ChatMessage[]): string {
  return messages
    .map((m) => {
      const heading = m.role === 'user' ? '## User' : '## T-Nexus IDE';
      const body = m.content.trim() || (m.error ? `Error: ${m.error}` : '');
      return `${heading}\n\n${body}`;
    })
    .join('\n\n---\n\n');
}

export function buildCompactedMessages(messages: ChatMessage[]): ChatMessage[] {
  if (messages.length < 4) {
    return messages;
  }
  const older = messages.slice(0, -2);
  const recent = messages.slice(-2);
  const bullets = older
    .filter((m) => m.content.trim().length > 0)
    .map((m) => `- **${m.role}**: ${m.content.replace(/\s+/g, ' ').trim().slice(0, 180)}`);
  const summary: ChatMessage = {
    id: `compact-${Date.now()}`,
    role: 'assistant',
    content: `**Compacted earlier context (${older.length} messages):**\n${bullets.join('\n')}`,
  };
  return [summary, ...recent];
}

export function markApprovalDecision(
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

export function markCheckpointRestored(messages: ChatMessage[], restoredId: string): ChatMessage[] {
  const targetIdx = messages.findIndex((m) =>
    m.checkpoints?.some((cp) => cp.checkpointId === restoredId)
  );
  const sliced = targetIdx >= 0 ? messages.slice(0, targetIdx + 1) : messages;
  return sliced.map((m) => ({
    ...m,
    checkpoints: m.checkpoints?.map((cp) =>
      cp.checkpointId === restoredId ? { ...cp, restored: true } : cp
    ),
  }));
}

function applyChatChunkToList(messages: ChatMessage[], payload: ChatChunkEvent): ChatMessage[] {
  return messages.map((m) =>
    m.id === payload.request_id
      ? {
          ...m,
          content: m.content + (payload.delta || ''),
          streaming: !payload.done,
          error: payload.error || m.error,
        }
      : m
  );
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

export function applyAgentPayload(
  payload: AgentEvent,
  activeReqIdRef: React.MutableRefObject<string | null>,
  setMessages: React.Dispatch<React.SetStateAction<ChatMessage[]>>,
  setBusy: React.Dispatch<React.SetStateAction<boolean>>,
  setTabs: React.Dispatch<React.SetStateAction<OpenChatTab[]>>
): void {
  const isDone = payload.event.kind === 'done';
  if (payload.request_id === activeReqIdRef.current) {
    setMessages((prev) =>
      prev.map((m) => (m.id === payload.request_id ? applyAgentEvent(m, payload.event) : m))
    );
    if (isDone) {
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
            messages: tab.messages.map((m) =>
              m.id === payload.request_id ? applyAgentEvent(m, payload.event) : m
            ),
            busy: !isDone,
            activeRequestId: isDone ? null : tab.activeRequestId,
          }
        : tab
    )
  );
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
    case 'command_approval_required':
      return {
        ...msg,
        approvals: [
          ...(msg.approvals || []),
          {
            approvalId: ev.approval_id,
            command: ev.command,
            dangerous: ev.dangerous,
          },
        ],
      };
    case 'diagnostics_requested':
      return msg;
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
