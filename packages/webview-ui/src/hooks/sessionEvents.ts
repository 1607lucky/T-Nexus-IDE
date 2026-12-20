import React from 'react';
import type { AgentEvent, ChatChunkEvent, IndexStats } from '@t-nexus/shared-protocol';
import { UiLanguage } from '../i18n';
import {
  ChatMessage,
  ContextAttachment,
  OpenChatTab,
  SavedSession,
  SavedSessionSummary,
  SessionMode,
  SessionTarget,
  SlashCommandItem,
} from '../types';
import { applyAgentEvent } from './messageTimeline';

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
  setTarget: React.Dispatch<React.SetStateAction<SessionTarget | undefined>>;
  setAutoRun?: React.Dispatch<React.SetStateAction<boolean>>;
  setPermissionMode?: React.Dispatch<React.SetStateAction<'ask' | 'auto' | 'always'>>;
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
  'tabs/restored': (p, s) => {
    const tabs = (p.tabs as OpenChatTab[]) || [];
    if (tabs.length === 0) {
      return;
    }
    s.setTabs(tabs);
    const active = tabs.find((t) => t.id === p.activeId) ?? tabs[0];
    s.setSessionId(active.id);
    s.setMode(active.mode);
    s.setMessages(
      (active.messages || []).map((m) =>
        m.streaming && !active.busy ? { ...m, streaming: false } : m
      )
    );
    s.setAttachments(active.attachments);
    s.setTarget(active.target);
    s.setBusy(Boolean(active.busy));
    s.activeReqIdRef.current = active.busy ? (active.activeRequestId ?? null) : null;
  },
  'config/models': (p, s) => {
    s.setActiveModel(String(p.activeModel || 'mock'));
    s.setModels((p.models as string[]) || []);
    if (p.language === 'zh-CN' || p.language === 'en') {
      s.setLanguage(p.language);
    }
    if (
      p.permissionMode === 'ask' ||
      p.permissionMode === 'auto' ||
      p.permissionMode === 'always'
    ) {
      s.setPermissionMode?.(p.permissionMode);
      s.setAutoRun?.(p.permissionMode !== 'ask');
    }
  },
  'config/language': (p, s) => {
    if (p.language === 'zh-CN' || p.language === 'en') {
      s.setLanguage(p.language);
    }
    if (
      p.permissionMode === 'ask' ||
      p.permissionMode === 'auto' ||
      p.permissionMode === 'always'
    ) {
      s.setPermissionMode?.(p.permissionMode);
      s.setAutoRun?.(p.permissionMode !== 'ask');
    }
  },
  'chat/compactResult': (p, s) => {
    const summary = String(p.summary || '');
    if (!summary) {
      return;
    }
    s.setMessages((prev) => buildCompactedMessages(prev, summary));
  },
  'ui/setMode': (p, s) => {
    if (typeof p.mode === 'string') {
      s.setMode(p.mode as SessionMode);
    }
  },
  'ui/cycleMode': (_p, s) => {
    s.setMode((prev) => {
      const modes: SessionMode[] = ['agent', 'ask', 'plan', 'debug'];
      return modes[(modes.indexOf(prev) + 1) % modes.length];
    });
  },
  'ui/newChat': (p, s) => {
    const nextId = `session-${Date.now()}`;
    const target = p?.target as SessionTarget | undefined;
    const title = typeof p?.title === 'string' && p.title.trim() ? p.title.trim() : undefined;
    s.setMessages([]);
    s.setAttachments([]);
    s.setBusy(false);
    s.activeReqIdRef.current = null;
    s.setTarget(target);
    s.setSessionId(nextId);
    if (target || title) {
      s.setTabs((prev) => [
        ...prev,
        {
          id: nextId,
          title: title || target?.name || 'New Chat',
          mode: 'agent',
          messages: [],
          attachments: [],
          target,
        },
      ]);
    }
  },
  'ui/selectTab': (p, s) => {
    const tabId = String(p.tabId || '');
    if (!tabId) {
      return;
    }
    s.setTabs((prev) => {
      const target = prev.find((t) => t.id === tabId);
      if (!target) {
        return prev;
      }
      s.activeReqIdRef.current = target.activeRequestId ?? null;
      s.setBusy(Boolean(target.busy));
      s.setSessionId(target.id);
      s.setMode(target.mode);
      s.setMessages(target.messages);
      s.setAttachments(target.attachments);
      s.setTarget(target.target);
      s.setHistoryOpen(false);
      return prev.map((t) => (t.id === tabId ? { ...t, unread: false } : t));
    });
  },
  'ui/daemonRestarted': (_p, s) => {
    s.setBusy(false);
    const reqId = s.activeReqIdRef.current;
    s.activeReqIdRef.current = null;
    const finishedAt = Date.now();
    const stopMsg = (m: ChatMessage): ChatMessage => {
      const interrupted = Boolean(m.streaming || m.id === reqId);
      const startedAt = m.startedAt ?? m.reasoningStartedAt;
      return {
        ...m,
        streaming: false,
        finishedAt: interrupted ? (m.finishedAt ?? finishedAt) : m.finishedAt,
        durationMs: interrupted
          ? (m.durationMs ?? (startedAt ? Math.max(0, finishedAt - startedAt) : undefined))
          : m.durationMs,
        error: interrupted ? m.error || '服务已重启，该轮对话已中断，可点击重试。' : m.error,
        approvals: m.approvals?.map((a) => (a.decision ? a : { ...a, decision: 'rejected' })),
      };
    };
    s.setMessages((prev) => prev.map(stopMsg));
    s.setTabs((prev) =>
      prev.map((tab) => ({
        ...tab,
        busy: false,
        activeRequestId: null,
        messages: tab.messages.map(stopMsg),
      }))
    );
  },
  'sessions/loaded': (p, s) => {
    const loaded = p.session as SavedSession;
    s.setSessionId(loaded.id);
    s.setMode(loaded.mode);
    s.setMessages(loaded.messages);
    s.setTarget(loaded.target);
    s.setBusy(false);
    s.activeReqIdRef.current = null;
    s.setHistoryOpen(false);
  },
};

const UI_FORWARD = new Set([
  'ui/openModeMenu',
  'ui/prevTab',
  'ui/nextTab',
  'ui/closeTab',
  'ui/cancel',
]);

export function routeExtensionMessage(
  msg: { type: string; payload: Record<string, unknown> },
  s: RouterSetters
): void {
  MESSAGE_HANDLERS[msg.type]?.(msg.payload, s);
  if (UI_FORWARD.has(msg.type)) {
    window.dispatchEvent(new CustomEvent('tnexus-ui', { detail: msg.type }));
  }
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

export function buildCompactedMessages(
  messages: ChatMessage[],
  modelSummary?: string
): ChatMessage[] {
  if (messages.length < 4) {
    return messages;
  }
  const older = messages.slice(0, -2);
  const recent = messages.slice(-2);
  const summary: ChatMessage = {
    id: `compact-${Date.now()}`,
    role: 'assistant',
    content:
      modelSummary ||
      `**Compacted earlier context (${older.length} messages):**\n${older
        .filter((m) => m.content.trim().length > 0)
        .map((m) => `- **${m.role}**: ${m.content.replace(/\s+/g, ' ').trim().slice(0, 180)}`)
        .join('\n')}`,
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
  return messages.map((m) => ({
    ...m,
    checkpoints: m.checkpoints?.map((cp) =>
      cp.checkpointId === restoredId ? { ...cp, restored: true } : cp
    ),
  }));
}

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
            unread: isDone ? true : tab.unread,
            activeRequestId: isDone ? null : tab.activeRequestId,
          }
        : tab
    )
  );
}
