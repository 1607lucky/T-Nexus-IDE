import React, { useEffect } from 'react';
import { createSessionId } from '../ids';
import { postToHost } from '../services/host';
import {
  ChatMessage,
  ContextAttachment,
  OpenChatTab,
  PermissionMode,
  SessionMode,
  SessionTarget,
} from '../types';

export function deriveTabTitle(
  messages: ChatMessage[],
  fallbackTitle?: string,
  target?: SessionTarget
): string {
  const firstUser = messages.find((m) => m.role === 'user');
  if (!firstUser) {
    if (fallbackTitle && fallbackTitle !== 'New Chat' && fallbackTitle !== target?.name) {
      return fallbackTitle;
    }
    return 'New Chat';
  }
  const clean = String(firstUser.content || '')
    .replace(/\s+/g, ' ')
    .trim();
  return clean.length > 22 ? `${clean.slice(0, 22)}…` : clean || 'New Chat';
}

interface TabSyncDeps {
  tabs: OpenChatTab[];
  setTabs: React.Dispatch<React.SetStateAction<OpenChatTab[]>>;
  sessionId: string;
  mode: SessionMode;
  messages: ChatMessage[];
  attachments: ContextAttachment[];
  target?: SessionTarget;
  sessionPermission?: PermissionMode;
  busy: boolean;
  activeReqIdRef: React.MutableRefObject<string | null>;
  setSessionId: React.Dispatch<React.SetStateAction<string>>;
  setMode: React.Dispatch<React.SetStateAction<SessionMode>>;
  setMessages: React.Dispatch<React.SetStateAction<ChatMessage[]>>;
  setAttachments: React.Dispatch<React.SetStateAction<ContextAttachment[]>>;
  setTarget: React.Dispatch<React.SetStateAction<SessionTarget | undefined>>;
  setSessionPermission: React.Dispatch<React.SetStateAction<PermissionMode | undefined>>;
  setBusy: React.Dispatch<React.SetStateAction<boolean>>;
  setHistoryOpen: React.Dispatch<React.SetStateAction<boolean>>;
  clearQueue: (sessionId?: string) => void;
}

function applyTabState(d: TabSyncDeps, target: OpenChatTab): void {
  d.activeReqIdRef.current = target.activeRequestId ?? null;
  d.setBusy(Boolean(target.busy));
  d.setSessionId(target.id);
  d.setMode(target.mode);
  d.setMessages(target.messages);
  d.setAttachments(target.attachments);
  d.setTarget(target.target);
  d.setSessionPermission(target.permissionMode);
}

function makeFreshTab(mode: SessionMode, title?: string, target?: SessionTarget): OpenChatTab {
  return {
    id: createSessionId(),
    title: title?.trim() || 'New Chat',
    mode,
    messages: [],
    attachments: [],
    busy: false,
    activeRequestId: null,
    target,
  };
}

export function useChatTabs(d: TabSyncDeps) {
  useEffect(() => {
    d.setTabs((prev) => {
      const idx = prev.findIndex((t) => t.id === d.sessionId);
      const existing = idx >= 0 ? prev[idx] : undefined;
      const updated: OpenChatTab = {
        id: d.sessionId,
        title: deriveTabTitle(d.messages, existing?.title, d.target),
        mode: d.mode,
        messages: d.messages,
        attachments: d.attachments,
        busy: d.busy,
        activeRequestId: d.activeReqIdRef.current,
        target: d.target,
        ...(d.sessionPermission ? { permissionMode: d.sessionPermission } : {}),
      };
      if (idx < 0) {
        return [...prev, updated];
      }
      const next = [...prev];
      next[idx] = updated;
      return next;
    });
  }, [
    d.sessionId,
    d.mode,
    d.messages,
    d.attachments,
    d.target,
    d.sessionPermission,
    d.busy,
    d.activeReqIdRef,
    d.setTabs,
  ]);

  const openNewTab = (opts?: { title?: string; target?: SessionTarget }) => {
    const hasCustom = Boolean(opts?.title?.trim() || opts?.target);
    if (!hasCustom && d.messages.length === 0 && !d.busy) {
      d.setHistoryOpen(false);
      return;
    }
    const fresh = makeFreshTab(d.mode, opts?.title, opts?.target ?? d.target);
    d.setTabs((prev) => [...prev, fresh]);
    applyTabState(d, fresh);
    d.setHistoryOpen(false);
  };

  const selectTab = (tabId: string) => {
    const target = tabId !== d.sessionId ? d.tabs.find((t) => t.id === tabId) : undefined;
    if (!target) {
      return;
    }
    applyTabState(d, { ...target, unread: false });
    d.setTabs((prev) => prev.map((t) => (t.id === tabId ? { ...t, unread: false } : t)));
    d.setHistoryOpen(false);
  };

  const closeTab = (tabId: string) => {
    d.clearQueue(tabId);
    const closing = d.tabs.find((t) => t.id === tabId);
    if (closing?.activeRequestId) {
      postToHost('request/cancel', { requestId: closing.activeRequestId });
    }
    const preservedTarget = closing?.target ?? d.target;
    const remaining = d.tabs.filter((t) => t.id !== tabId);
    if (tabId !== d.sessionId) {
      d.setTabs(remaining);
      return;
    }
    const sameTargetTabs = remaining.filter(
      (t) => (t.target?.path ?? '') === (preservedTarget?.path ?? '')
    );
    if (sameTargetTabs.length > 0) {
      d.setTabs(remaining);
      applyTabState(d, sameTargetTabs[sameTargetTabs.length - 1]);
      return;
    }
    const fresh = makeFreshTab(d.mode, undefined, preservedTarget);
    d.setTabs([...remaining, fresh]);
    applyTabState(d, fresh);
  };

  const stepTab = (dir: number) => {
    if (d.tabs.length === 0) {
      return;
    }
    const idx = Math.max(
      0,
      d.tabs.findIndex((t) => t.id === d.sessionId)
    );
    const next = d.tabs[(idx + dir + d.tabs.length) % d.tabs.length];
    if (next) {
      selectTab(next.id);
    }
  };

  const moveTab = (from: number, to: number) => {
    if (from === to || from < 0 || to < 0 || from >= d.tabs.length || to >= d.tabs.length) {
      return;
    }
    d.setTabs((prev) => {
      const next = [...prev];
      const [item] = next.splice(from, 1);
      next.splice(to, 0, item);
      return next;
    });
  };

  return { tabs: d.tabs, openNewTab, selectTab, closeTab, moveTab, stepTab };
}
