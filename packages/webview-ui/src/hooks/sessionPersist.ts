import { useEffect, useRef } from 'react';
import { postToHost } from '../services/host';
import { ChatMessage, OpenChatTab, SavedSession, SessionMode, SessionTarget } from '../types';

const BUSY_SESSION_SAVE_INTERVAL_MS = 4000;
const IDLE_SAVE_INTERVAL_MS = 300;
const TABS_SAVE_INTERVAL_MS = 250;

export function useAutoSaveSession(
  sessionId: string,
  mode: SessionMode,
  busy: boolean,
  messages: ChatMessage[],
  target?: SessionTarget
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
    const interval = busy ? BUSY_SESSION_SAVE_INTERVAL_MS : IDLE_SAVE_INTERVAL_MS;
    const wait = Math.max(0, interval - (Date.now() - lastRef.current));
    if (wait === 0) {
      fire();
      return;
    }
    if (timerRef.current === null) {
      timerRef.current = window.setTimeout(fire, wait);
    }
  }, [busy, messages, mode, sessionId, target]);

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

export function usePersistTabs(tabs: OpenChatTab[], activeId: string): void {
  const buildRef = useRef<() => unknown>(() => null);
  buildRef.current = () => ({
    tabs: tabs.map((tab) => ({ ...tab, messages: [] })),
    activeId,
  });
  const prevCountRef = useRef(tabs.length);
  const prevActiveRef = useRef(activeId);
  const timerRef = useRef<number | null>(null);
  const lastRef = useRef(0);

  useEffect(() => {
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
  }, [tabs, activeId]);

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
  useEffect(() => {
    if (busy || messages.length < 6) {
      return;
    }
    const chars = messages.reduce((sum, m) => sum + m.content.length, 0);
    if (chars / 4 > 100_000) {
      compact();
    }
  }, [busy, messages, compact]);
}

const STREAM_STALL_LIMIT_MS = 120_000;
const STREAM_STALL_CHECK_MS = 5_000;

const ACTIVE_RECONCILE_MS = 15_000;

/**
 * While a request is streaming, periodically ask the host whether the daemon
 * still considers it active. If the daemon has moved on (finished, crashed, or
 * the terminal event was lost), finalize locally so the UI never hangs.
 */
export function useActiveReconcile(
  busy: boolean,
  requestId: string | null,
  check: (requestId: string) => void
): void {
  useEffect(() => {
    if (!busy || !requestId) {
      return;
    }
    // Do not check immediately: the daemon marks a request active slightly
    // after the client starts it, so an instant check could false-positive.
    const id = window.setInterval(() => check(requestId), ACTIVE_RECONCILE_MS);
    return () => window.clearInterval(id);
  }, [busy, requestId, check]);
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
  cancel: () => void
): void {
  useEffect(() => {
    if (!busy) {
      return;
    }
    const id = window.setInterval(() => {
      const streaming = messages.filter((m) => m.streaming);
      if (streaming.length === 0) {
        return;
      }
      const now = Date.now();
      const last = Math.max(...streaming.map((m) => m.lastActivityAt ?? m.startedAt ?? 0));
      if (last > 0 && now - last >= STREAM_STALL_LIMIT_MS) {
        cancel();
      }
    }, STREAM_STALL_CHECK_MS);
    return () => window.clearInterval(id);
  }, [busy, messages, cancel]);
}
