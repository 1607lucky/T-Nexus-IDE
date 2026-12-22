import React from 'react';
import type { AgentEvent } from '@t-nexus/shared-protocol';
import { UiLanguage } from '../i18n';
import { createSessionId } from '../ids';
import { setContextWindowMeta } from '../services/contextWindowMeta';
import { postToHost } from '../services/host';
import { applyChatChunk } from './chatChunkReducer';
import {
  ChatMessage,
  ContextReport,
  ContextAttachment,
  OpenChatTab,
  SavedSession,
  SavedSessionSummary,
  SessionMode,
  SessionTarget,
  SlashCommandItem,
} from '../types';
import { applyAgentEvent } from './messageTimeline';
import { finalizeAllInterrupted, finalizeInterruptedMessage } from './finalizeMessage';
import {
  buildCompactedMessages,
  formatIndexStatus,
  markCheckpointRestored,
} from './sessionFormatters';

export interface RouterSetters {
  activeReqIdRef: React.MutableRefObject<string | null>;
  setIndexing: React.Dispatch<React.SetStateAction<boolean>>;
  setIndexLabel: React.Dispatch<React.SetStateAction<string>>;
  setContextReport?: React.Dispatch<React.SetStateAction<ContextReport | null>>;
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
  /** Configured model context window (tokens), null = default 128k. */
  setContextWindow?: React.Dispatch<React.SetStateAction<number | null>>;
  setTabs: React.Dispatch<React.SetStateAction<OpenChatTab[]>>;
  setTabsReady?: React.Dispatch<React.SetStateAction<boolean>>;
  setTarget: React.Dispatch<React.SetStateAction<SessionTarget | undefined>>;
  setAutoRun?: React.Dispatch<React.SetStateAction<boolean>>;
  setPermissionMode?: React.Dispatch<React.SetStateAction<'ask' | 'auto' | 'always'>>;
  /** Last seen agent-event seq per session for gap detection. */
  lastSeqRef?: React.MutableRefObject<Record<string, number>>;
  /** Re-pull the authoritative session snapshot after a detected gap. */
  requestResync?: () => void;
  /** Finalize a streaming request that the daemon reports as no longer active. */
  reconcileActive?: (requestId: string, active: boolean) => void;
}

type MessageHandler = (payload: Record<string, unknown>, s: RouterSetters) => void;

const MESSAGE_HANDLERS: Record<string, MessageHandler> = {
  'index/status': (p, s) => {
    if (p?.indexing) {
      s.setIndexing(true);
      return;
    }
    s.setIndexing(false);
    // Transient query failures (daemon restarting, connection blip) must not
    // downgrade the pill to 未索引: keep the previous label until a fresh
    // successful status arrives.
    if (p?.error) {
      return;
    }
    s.setIndexLabel(formatIndexStatus(p));
  },
  'context/reportResult': (p, s) => {
    s.setContextReport?.(p as unknown as ContextReport);
  },
  'checkpoint/restored': (p, s) => {
    s.setMessages((prev) => markCheckpointRestored(prev, p.checkpointId as string));
  },
  'chat/chunk': (p, s) => {
    applyChatChunk(p as never, s.activeReqIdRef, s.setMessages, s.setBusy, s.setTabs);
  },
  'agent/event': (p, s) => {
    const ev = p as unknown as AgentEvent;
    if (hasSeqGap(ev, s)) {
      s.requestResync?.();
    }
    applyAgentPayload(ev, s.activeReqIdRef, s.setMessages, s.setBusy, s.setTabs);
  },
  'ui/resyncRequired': (_p, s) => {
    s.requestResync?.();
  },
  'agent/requestsDropped': (p, s) => {
    // Host reconciled after a daemon reconnect: these requests died without
    // their terminal events reaching us. The synthesized `agent/event`
    // (error+done) frames usually handle finalization; this handler is the
    // safety net for requests that match no known tab message (e.g. before a
    // tabs/load rehydrate). Never leave a tab stuck busy.
    const ids = new Set((p.request_ids as string[]) || []);
    if (ids.size === 0) {
      return;
    }
    const finishedAt = Date.now();
    if (s.activeReqIdRef.current && ids.has(s.activeReqIdRef.current)) {
      s.activeReqIdRef.current = null;
      s.setBusy(false);
      s.setMessages((prev) => prev.map((m) => finalizeInterruptedMessage(m, finishedAt)));
    }
    s.setTabs((prev) =>
      prev.map((tab) => {
        const hit =
          (tab.activeRequestId && ids.has(tab.activeRequestId)) ||
          tab.messages.some((m) => m.streaming && ids.has(m.id));
        if (!hit) {
          return tab;
        }
        return {
          ...tab,
          busy: false,
          activeRequestId: null,
          messages: tab.messages.map((m) => finalizeInterruptedMessage(m, finishedAt)),
        };
      })
    );
  },
  'session/isActiveResult': (p, s) => {
    s.reconcileActive?.(String(p.requestId || ''), Boolean(p.active));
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
    s.setTabsReady?.(true);
    const tabs = (p.tabs as OpenChatTab[]) || [];
    if (tabs.length === 0) {
      return;
    }
    const active = tabs.find((t) => t.id === p.activeId) ?? tabs[0];
    const restoredMsgs = (active.messages || []).map((m) =>
      m.streaming && !active.busy ? { ...m, streaming: false } : m
    );
    const keepingLive = Boolean(
      active.busy && active.activeRequestId && active.activeRequestId === s.activeReqIdRef.current
    );
    s.setTabs((prev) =>
      tabs.map((tab) => {
        const live = prev.find(
          (t) =>
            t.id === tab.id &&
            tab.busy &&
            tab.activeRequestId &&
            t.activeRequestId === tab.activeRequestId
        );
        return live ? { ...tab, messages: live.messages } : tab;
      })
    );
    if (keepingLive) {
      return;
    }
    s.setSessionId(active.id);
    s.setMode(active.mode);
    s.setMessages(restoredMsgs);
    s.setAttachments(active.attachments);
    s.setTarget(active.target);
    s.setBusy(Boolean(active.busy));
    s.activeReqIdRef.current = active.busy ? (active.activeRequestId ?? null) : null;
  },
  'config/models': (p, s) => {
    s.setActiveModel(String(p.activeModel || 'mock'));
    s.setModels((p.models as string[]) || []);
    const win =
      typeof p.contextWindowTokens === 'number' && p.contextWindowTokens > 0
        ? p.contextWindowTokens
        : null;
    setContextWindowMeta(
      win,
      typeof p.contextWindowSource === 'string' ? p.contextWindowSource : undefined,
      typeof p.modelMaxContextWindow === 'number' ? p.modelMaxContextWindow : null
    );
    s.setContextWindow?.(win);
    applyLanguageAndPermission(p, s);
  },
  'config/language': (p, s) => {
    applyLanguageAndPermission(p, s);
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
    s.setTabsReady?.(true);
    const nextId = createSessionId();
    const target = p?.target as SessionTarget | undefined;
    const title = typeof p?.title === 'string' && p.title.trim() ? p.title.trim() : undefined;
    s.setMessages([]);
    s.setAttachments([]);
    s.setBusy(false);
    s.activeReqIdRef.current = null;
    s.setTarget(target);
    s.setSessionId(nextId);
    s.setTabs((prev) => [
      ...prev.filter((t) => t.messages.length > 0 || t.busy),
      {
        id: nextId,
        title: title || 'New Chat',
        mode: 'agent',
        messages: [],
        attachments: [],
        target,
      },
    ]);
  },
  'ui/selectTab': (p, s) => {
    const tabId = String(p.tabId || '');
    if (!tabId) {
      return;
    }
    let selected: OpenChatTab | undefined;
    s.setTabs((prev) => {
      const target = prev.find((t) => t.id === tabId);
      if (!target) {
        return prev;
      }
      selected = target;
      return prev.map((t) => (t.id === tabId ? { ...t, unread: false } : t));
    });
    queueMicrotask(() => {
      if (!selected) {
        return;
      }
      s.activeReqIdRef.current = selected.activeRequestId ?? null;
      s.setBusy(Boolean(selected.busy));
      s.setSessionId(selected.id);
      s.setMode(selected.mode);
      s.setMessages(selected.messages);
      s.setAttachments(selected.attachments);
      s.setTarget(selected.target);
      s.setHistoryOpen(false);
    });
  },
  'ui/daemonRestarted': (_p, s) => {
    s.setBusy(false);
    const reqId = s.activeReqIdRef.current;
    s.activeReqIdRef.current = null;
    const finishedAt = Date.now();
    s.setMessages((prev) => finalizeAllInterrupted(prev, reqId, finishedAt));
    s.setTabs((prev) =>
      prev.map((tab) => ({
        ...tab,
        busy: false,
        activeRequestId: null,
        messages: finalizeAllInterrupted(tab.messages, reqId, finishedAt),
      }))
    );
  },
  'sessions/loaded': (p, s) => {
    s.setTabsReady?.(true);
    const loaded = p.session as SavedSession;
    const activeMsg = (loaded.messages || []).find((m) => m.streaming);
    s.setSessionId(loaded.id);
    s.setMode(loaded.mode);
    s.setMessages(loaded.messages);
    s.setAttachments([]);
    s.setTarget(loaded.target);
    s.setBusy(Boolean(activeMsg));
    s.activeReqIdRef.current = activeMsg?.id ?? null;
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

export function routeHostMessage(
  msg: { type: string; payload: Record<string, unknown> },
  s: RouterSetters
): void {
  MESSAGE_HANDLERS[msg.type]?.(msg.payload, s);
  if (UI_FORWARD.has(msg.type)) {
    window.dispatchEvent(new CustomEvent('tnexus-ui', { detail: msg.type }));
  }
}

function applyLanguageAndPermission(p: Record<string, unknown>, s: RouterSetters): void {
  if (p.language === 'zh-CN' || p.language === 'en') {
    s.setLanguage(p.language);
  }
  if (p.permissionMode === 'ask' || p.permissionMode === 'auto' || p.permissionMode === 'always') {
    s.setPermissionMode?.(p.permissionMode);
    s.setAutoRun?.(p.permissionMode !== 'ask');
  }
}

function hasSeqGap(ev: AgentEvent, s: RouterSetters): boolean {
  if (!s.lastSeqRef) {
    return false;
  }
  const sessionId = ev.session_id;
  if (!sessionId) {
    return false;
  }
  const prev = s.lastSeqRef.current[sessionId] ?? 0;
  const next = ev.seq ?? 0;
  if (next > 0 && prev > 0 && next > prev + 1) {
    s.lastSeqRef.current[sessionId] = next;
    return true;
  }
  if (next > 0) {
    s.lastSeqRef.current[sessionId] = next;
  }
  return false;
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
  let sessionToSave: Record<string, unknown> | null = null;
  setTabs((prev) =>
    prev.map((tab) => {
      if (tab.activeRequestId !== payload.request_id) {
        return tab;
      }
      const nextMessages = tab.messages.map((m) =>
        m.id === payload.request_id ? applyAgentEvent(m, payload.event) : m
      );
      if (isDone && nextMessages.length > 0) {
        sessionToSave = {
          id: tab.id,
          title: tab.title,
          mode: tab.mode,
          updatedAt: Date.now(),
          messages: nextMessages,
          target: tab.target,
        };
      }
      return {
        ...tab,
        messages: nextMessages,
        busy: !isDone,
        unread: isDone ? true : tab.unread,
        activeRequestId: isDone ? null : tab.activeRequestId,
      };
    })
  );
  queueMicrotask(() => {
    if (sessionToSave) {
      postToHost('sessions/save', { session: sessionToSave });
    }
  });
}
