import React, { useEffect, useState } from 'react';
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
  sessionId: string;
  mode: SessionMode;
  messages: ChatMessage[];
  attachments: ContextAttachment[];
  busy: boolean;
  setSessionId: React.Dispatch<React.SetStateAction<string>>;
  setMode: React.Dispatch<React.SetStateAction<SessionMode>>;
  setMessages: React.Dispatch<React.SetStateAction<ChatMessage[]>>;
  setAttachments: React.Dispatch<React.SetStateAction<ContextAttachment[]>>;
  setHistoryOpen: React.Dispatch<React.SetStateAction<boolean>>;
  clearQueue: () => void;
}

function applyTabState(d: TabSyncDeps, target: OpenChatTab): void {
  d.setSessionId(target.id);
  d.setMode(target.mode);
  d.setMessages(target.messages);
  d.setAttachments(target.attachments);
}

export function useChatTabs(d: TabSyncDeps) {
  const [tabs, setTabs] = useState<OpenChatTab[]>(() => [
    { id: d.sessionId, title: 'New Chat', mode: d.mode, messages: [], attachments: [] },
  ]);

  useEffect(() => {
    const updated: OpenChatTab = {
      id: d.sessionId,
      title: deriveTabTitle(d.messages),
      mode: d.mode,
      messages: d.messages,
      attachments: d.attachments,
    };
    setTabs((prev) => {
      const idx = prev.findIndex((t) => t.id === d.sessionId);
      if (idx < 0) {
        return [...prev, updated];
      }
      const next = [...prev];
      next[idx] = updated;
      return next;
    });
  }, [d.sessionId, d.mode, d.messages, d.attachments]);

  const openNewTab = () => {
    if (d.busy) {
      return;
    }
    if (d.messages.length === 0) {
      d.setHistoryOpen(false);
      return;
    }
    const fresh: OpenChatTab = {
      id: `session-${Date.now()}`,
      title: 'New Chat',
      mode: d.mode,
      messages: [],
      attachments: [],
    };
    d.clearQueue();
    setTabs((prev) => [...prev, fresh]);
    applyTabState(d, fresh);
    d.setHistoryOpen(false);
  };

  const selectTab = (tabId: string) => {
    const target = !d.busy && tabId !== d.sessionId ? tabs.find((t) => t.id === tabId) : undefined;
    if (!target) {
      return;
    }
    d.clearQueue();
    applyTabState(d, target);
    d.setHistoryOpen(false);
  };

  const closeTab = (tabId: string) => {
    if (d.busy) {
      return;
    }
    const remaining = tabs.filter((t) => t.id !== tabId);
    if (remaining.length === 0) {
      const fresh: OpenChatTab = {
        id: `session-${Date.now()}`,
        title: 'New Chat',
        mode: d.mode,
        messages: [],
        attachments: [],
      };
      setTabs([fresh]);
      applyTabState(d, fresh);
      return;
    }
    setTabs(remaining);
    if (tabId === d.sessionId) {
      applyTabState(d, remaining[remaining.length - 1]);
    }
  };

  return { tabs, openNewTab, selectTab, closeTab };
}
