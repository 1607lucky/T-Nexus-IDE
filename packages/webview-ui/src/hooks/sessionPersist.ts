import { useEffect, useRef } from 'react';
import { postToExtension } from '../services/vscode';
import { ChatMessage, OpenChatTab, SavedSession, SessionMode, SessionTarget } from '../types';

const BUSY_SESSION_SAVE_INTERVAL_MS = 4000;
const IDLE_SAVE_INTERVAL_MS = 300;

function useThrottledPost(
  type: string,
  build: () => unknown,
  intervalMs: number,
  enabled: boolean,
  deps: unknown[]
): void {
  const buildRef = useRef(build);
  buildRef.current = build;
  const timerRef = useRef<number | null>(null);
  const lastRef = useRef(0);

  useEffect(() => {
    if (!enabled) {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      return;
    }
    const fire = () => {
      timerRef.current = null;
      lastRef.current = Date.now();
      const payload = buildRef.current();
      if (payload !== null && payload !== undefined) {
        postToExtension(type, payload);
      }
    };
    const wait = Math.max(0, intervalMs - (Date.now() - lastRef.current));
    if (wait === 0) {
      fire();
      return;
    }
    if (timerRef.current === null) {
      timerRef.current = window.setTimeout(fire, wait);
    }
  }, [type, intervalMs, enabled, ...deps]);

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

export function useAutoSaveSession(
  sessionId: string,
  mode: SessionMode,
  busy: boolean,
  messages: ChatMessage[],
  target?: SessionTarget
): void {
  const prevIdRef = useRef<string>(sessionId);
  const build = (): unknown => {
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
  useThrottledPost(
    'sessions/save',
    () => {
      if (prevIdRef.current !== sessionId || messages.length === 0) {
        return null;
      }
      return build();
    },
    busy ? BUSY_SESSION_SAVE_INTERVAL_MS : IDLE_SAVE_INTERVAL_MS,
    true,
    [busy, messages, mode, sessionId, target]
  );
  useEffect(() => {
    prevIdRef.current = sessionId;
  }, [sessionId]);
}

export function usePersistTabs(tabs: OpenChatTab[], activeId: string): void {
  const anyBusy = tabs.some((tab) => tab.busy);
  useThrottledPost('tabs/save', () => ({ tabs, activeId }), IDLE_SAVE_INTERVAL_MS, !anyBusy, [
    tabs,
    activeId,
    anyBusy,
  ]);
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
