import { useEffect, useRef } from 'react';
import { postToHost } from '../services/host';
import {
  ChatMessage,
  OpenChatTab,
  PermissionMode,
  SavedSession,
  SessionMode,
  SessionTarget,
} from '../types';

const BUSY_SESSION_SAVE_INTERVAL_MS = 4000;
const HEAVY_BUSY_SESSION_SAVE_INTERVAL_MS = 12000;
const HEAVY_SESSION_CHAR_THRESHOLD = 100_000;
const IDLE_SAVE_INTERVAL_MS = 300;
const TABS_SAVE_INTERVAL_MS = 250;

function totalSessionChars(messages: ChatMessage[]): number {
  let chars = 0;
  for (const m of messages) {
    chars += m.content.length;
    if (m.reasoning) {
      chars += m.reasoning.length;
    }
    if (m.tools) {
      for (const t of m.tools) {
        chars += (t.output?.length ?? 0) + (t.arguments?.length ?? 0);
      }
    }
  }
  return chars;
}

export function useAutoSaveSession(
  sessionId: string,
  mode: SessionMode,
  busy: boolean,
  messages: ChatMessage[],
  target?: SessionTarget,
  permissionMode?: PermissionMode
): void {
  const buildRef = useRef<() => unknown>(() => null);
  buildRef.current = () => {
    if (messages.length === 0) {
      return null;
    }
    const title = messages.find((m) => m.role === 'user')?.content.slice(0, 48) ?? 'Untitled chat';
    const session: SavedSession = {
      id: sessionId,
      title,
      mode,
      updatedAt: Date.now(),
      messages,
      target,
      ...(permissionMode ? { permissionMode } : {}),
    };
    return { session };
  };
  const prevIdRef = useRef(sessionId);
  const prevLenRef = useRef(messages.length);
  const prevBusyRef = useRef(busy);
  const timerRef = useRef<number | null>(null);
  const lastRef = useRef(0);

  useEffect(() => {
    const idChanged = prevIdRef.current !== sessionId;
    const lenChanged = prevLenRef.current !== messages.length;
    const finished = prevBusyRef.current && !busy;
    prevIdRef.current = sessionId;
    prevLenRef.current = messages.length;
    prevBusyRef.current = busy;
    if (messages.length === 0) {
      return;
    }
    const fire = () => {
      timerRef.current = null;
      lastRef.current = Date.now();
      const payload = buildRef.current();
      if (payload !== null && payload !== undefined) {
        postToHost('sessions/save', payload);
      }
    };
    if (idChanged || lenChanged || finished) {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      fire();
      return;
    }
    const interval = busy
      ? totalSessionChars(messages) >= HEAVY_SESSION_CHAR_THRESHOLD
        ? HEAVY_BUSY_SESSION_SAVE_INTERVAL_MS
        : BUSY_SESSION_SAVE_INTERVAL_MS
      : IDLE_SAVE_INTERVAL_MS;
    const wait = Math.max(0, interval - (Date.now() - lastRef.current));
    if (wait === 0) {
      fire();
      return;
    }
    if (timerRef.current === null) {
      timerRef.current = window.setTimeout(fire, wait);
    }
  }, [busy, messages, mode, permissionMode, sessionId, target]);

  useEffect(() => {
    const flush = () => {
      const payload = buildRef.current();
      if (payload !== null && payload !== undefined) {
        postToHost('sessions/save', payload);
      }
    };
    window.addEventListener('pagehide', flush);
    return () => window.removeEventListener('pagehide', flush);
  }, []);

  useEffect(
    () => () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    },
    []
  );
}

export function usePersistTabs(tabs: OpenChatTab[], activeId: string, ready: boolean): void {
  const readyRef = useRef(ready);
  readyRef.current = ready;
  const buildRef = useRef<() => unknown>(() => null);
  buildRef.current = () => {
    if (!readyRef.current) {
      return null;
    }
    return {
      tabs: tabs.map((tab) => ({ ...tab, messages: [] })),
      activeId,
    };
  };
  const prevCountRef = useRef(tabs.length);
  const prevActiveRef = useRef(activeId);
  const timerRef = useRef<number | null>(null);
  const lastRef = useRef(0);

  useEffect(() => {
    if (!ready) {
      prevCountRef.current = tabs.length;
      prevActiveRef.current = activeId;
      return;
    }
    const structural = prevCountRef.current !== tabs.length || prevActiveRef.current !== activeId;
    prevCountRef.current = tabs.length;
    prevActiveRef.current = activeId;
    const fire = () => {
      timerRef.current = null;
      lastRef.current = Date.now();
      const payload = buildRef.current();
      if (payload !== null && payload !== undefined) {
        postToHost('tabs/save', payload);
      }
    };
    if (structural) {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      fire();
      return;
    }
    const wait = Math.max(0, TABS_SAVE_INTERVAL_MS - (Date.now() - lastRef.current));
    if (wait === 0) {
      fire();
      return;
    }
    if (timerRef.current === null) {
      timerRef.current = window.setTimeout(fire, wait);
    }
  }, [tabs, activeId, ready]);

  useEffect(() => {
    const flush = () => {
      const payload = buildRef.current();
      if (payload !== null && payload !== undefined) {
        postToHost('tabs/save', payload);
      }
    };
    window.addEventListener('pagehide', flush);
    return () => window.removeEventListener('pagehide', flush);
  }, []);

  useEffect(
    () => () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    },
    []
  );
}

export function useAutoCompact(busy: boolean, messages: ChatMessage[], compact: () => void): void {
  const compactRef = useRef(compact);
  compactRef.current = compact;
  const lastSigRef = useRef('');

  useEffect(() => {
    if (busy || messages.length < 2) {
      return;
    }
    const chars = totalSessionChars(messages);
    if (chars / 4 > 100_000) {
      const sig = `${messages.length}:${chars}`;
      if (lastSigRef.current === sig) {
        return;
      }
      lastSigRef.current = sig;
      compactRef.current();
    }
  }, [busy, messages]);
}

const STREAM_STALL_LIMIT_MS = 300_000;
const STREAM_STALL_CHECK_MS = 5_000;

const ACTIVE_RECONCILE_MS = 15_000;

/**
 * While any request (active or background tab) is streaming, periodically ask
 * the host whether the daemon still considers it active. If the daemon has
 * moved on, finalize locally so neither active nor background tabs hang.
 */
export function useActiveReconcile(
  busy: boolean,
  requestId: string | null,
  tabs: OpenChatTab[],
  check: (requestId: string) => void
): void {
  const checkRef = useRef(check);
  checkRef.current = check;
  const idsRef = useRef<string[]>([]);
  const ids = new Set<string>();
  if (busy && requestId) {
    ids.add(requestId);
  }
  for (const tab of tabs) {
    if (tab.busy && tab.activeRequestId) {
      ids.add(tab.activeRequestId);
    }
  }
  idsRef.current = Array.from(ids);
  const hasAny = idsRef.current.length > 0;
  useEffect(() => {
    if (!hasAny) {
      return;
    }
    const id = window.setInterval(() => {
      for (const reqId of idsRef.current) {
        checkRef.current(reqId);
      }
    }, ACTIVE_RECONCILE_MS);
    return () => window.clearInterval(id);
  }, [hasAny]);
}

/**
 * Client-side stream watchdog. If a message stays `streaming` while its
 * `lastActivityAt` has not advanced for the stall limit, cancel the request so
 * the UI never hangs forever on a silently dropped stream. The daemon has its
 * own watchdog; this is a last-resort safety net for the browser tab.
 */
export function useStreamWatchdog(
  busy: boolean,
  messages: ChatMessage[],
  cancel: (reason?: string) => void
): void {
  const messagesRef = useRef(messages);
  messagesRef.current = messages;
  const cancelRef = useRef(cancel);
  cancelRef.current = cancel;

  useEffect(() => {
    if (!busy) {
      return;
    }
    const id = window.setInterval(() => {
      const streaming = messagesRef.current.filter(
        (m) =>
          m.streaming &&
          !(m.approvals || []).some((a) => !a.decision) &&
          !(m.questions || []).some((q) => !q.answer)
      );
      if (streaming.length === 0) {
        return;
      }
      const now = Date.now();
      const last = Math.max(...streaming.map((m) => m.lastActivityAt ?? m.startedAt ?? 0));
      if (last > 0 && now - last >= STREAM_STALL_LIMIT_MS) {
        cancelRef.current('响应超时（超过 300s 无新输出），已自动中断，可点击重试。');
      }
    }, STREAM_STALL_CHECK_MS);
    return () => window.clearInterval(id);
  }, [busy]);
}
