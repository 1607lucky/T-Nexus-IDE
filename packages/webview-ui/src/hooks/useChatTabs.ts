import React, { useEffect } from 'react';
import { postToExtension } from '../services/vscode';
import { ChatMessage, ContextAttachment, OpenChatTab, SessionMode } from '../types';

export function deriveTabTitle(messages: ChatMessage[]): string {
  const firstUser = messages.find((m) => m.role === 'user');
  if (!firstUser) {
    return 'New Chat';
  }
  const clean = firstUser.content.replace(/\s+/g, ' ').trim();
  return clean.length > 22 ? `${clean.slice(0, 22)}…` : clean || 'New Chat';
}

interface TabSyncDeps {
  tabs: OpenChatTab[];
  setTabs: React.Dispatch<React.SetStateAction<OpenChatTab[]>>;
  sessionId: string;
  mode: SessionMode;
  messages: ChatMessage[];
  attachments: ContextAttachment[];
  busy: boolean;
  activeReqIdRef: React.MutableRefObject<string | null>;
  setSessionId: React.Dispatch<React.SetStateAction<string>>;
  setMode: React.Dispatch<React.SetStateAction<SessionMode>>;
  setMessages: React.Dispatch<React.SetStateAction<ChatMessage[]>>;
  setAttachments: React.Dispatch<React.SetStateAction<ContextAttachment[]>>;
  setBusy: React.Dispatch<React.SetStateAction<boolean>>;
  setHistoryOpen: React.Dispatch<React.SetStateAction<boolean>>;
  clearQueue: () => void;
}

function applyTabState(d: TabSyncDeps, target: OpenChatTab): void {
  d.activeReqIdRef.current = target.activeRequestId ?? null;
  d.setBusy(Boolean(target.busy));
  d.setSessionId(target.id);
  d.setMode(target.mode);
  d.setMessages(target.messages);
  d.setAttachments(target.attachments);
}

function makeFreshTab(mode: SessionMode): OpenChatTab {
  return {
    id: `session-${Date.now()}`,
    title: 'New Chat',
    mode,
    messages: [],
    attachments: [],
    busy: false,
    activeRequestId: null,
  };
}

export function useChatTabs(d: TabSyncDeps) {
  useEffect(() => {
    const updated: OpenChatTab = {
      id: d.sessionId,
      title: deriveTabTitle(d.messages),
      mode: d.mode,
      messages: d.messages,
      attachments: d.attachments,
      busy: d.busy,
      activeRequestId: d.activeReqIdRef.current,
    };
    d.setTabs((prev) => {
      const idx = prev.findIndex((t) => t.id === d.sessionId);
      if (idx < 0) {
        return [...prev, updated];
      }
      const next = [...prev];
      next[idx] = updated;
      return next;
    });
  }, [d.sessionId, d.mode, d.messages, d.attachments, d.busy, d.activeReqIdRef, d.setTabs]);

  const openNewTab = () => {
    if (d.messages.length === 0 && !d.busy) {
      d.setHistoryOpen(false);
      return;
    }
    const fresh = makeFreshTab(d.mode);
    d.clearQueue();
    d.setTabs((prev) => [...prev, fresh]);
    applyTabState(d, fresh);
    d.setHistoryOpen(false);
  };

  const selectTab = (tabId: string) => {
    const target = tabId !== d.sessionId ? d.tabs.find((t) => t.id === tabId) : undefined;
    if (!target) {
      return;
    }
    d.clearQueue();
    applyTabState(d, target);
    d.setHistoryOpen(false);
  };

  const closeTab = (tabId: string) => {
    const closing = d.tabs.find((t) => t.id === tabId);
    if (closing?.activeRequestId) {
      postToExtension('request/cancel', { requestId: closing.activeRequestId });
    }
    const remaining = d.tabs.filter((t) => t.id !== tabId);
    if (remaining.length === 0) {
      const fresh = makeFreshTab(d.mode);
      d.setTabs([fresh]);
      applyTabState(d, fresh);
      return;
    }
    d.setTabs(remaining);
    if (tabId === d.sessionId) {
      applyTabState(d, remaining[remaining.length - 1]);
    }
  };

  return { tabs: d.tabs, openNewTab, selectTab, closeTab };
}
