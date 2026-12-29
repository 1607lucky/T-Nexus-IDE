import React, { useEffect, useRef, useState } from 'react';
import { ContextAttachment, QueuedPrompt, SessionMode } from '../types';

export type PromptQueueMap = Record<string, QueuedPrompt[]>;

const EMPTY_QUEUE: QueuedPrompt[] = [];

function setSessionList(
  map: PromptQueueMap,
  sessionId: string,
  list: QueuedPrompt[]
): PromptQueueMap {
  if (list.length === 0) {
    if (!(sessionId in map)) {
      return map;
    }
    const next = { ...map };
    delete next[sessionId];
    return next;
  }
  return { ...map, [sessionId]: list };
}

export function getSessionQueue(map: PromptQueueMap, sessionId: string): QueuedPrompt[] {
  return map[sessionId] ?? EMPTY_QUEUE;
}

export function enqueueForSession(
  map: PromptQueueMap,
  sessionId: string,
  item: QueuedPrompt
): PromptQueueMap {
  const current = map[sessionId] ?? EMPTY_QUEUE;
  return { ...map, [sessionId]: [...current, item] };
}

export function dequeueForSession(
  map: PromptQueueMap,
  sessionId: string
): { next: QueuedPrompt | null; restMap: PromptQueueMap } {
  const current = map[sessionId];
  if (!current || current.length === 0) {
    return { next: null, restMap: map };
  }
  const [next, ...rest] = current;
  return { next, restMap: setSessionList(map, sessionId, rest) };
}

export function removeFromSession(
  map: PromptQueueMap,
  sessionId: string,
  index: number
): PromptQueueMap {
  const current = map[sessionId];
  if (!current || index < 0 || index >= current.length) {
    return map;
  }
  return setSessionList(
    map,
    sessionId,
    current.filter((_, idx) => idx !== index)
  );
}

export function editInSession(
  map: PromptQueueMap,
  sessionId: string,
  index: number,
  text: string
): PromptQueueMap {
  const current = map[sessionId];
  if (!current || index < 0 || index >= current.length) {
    return map;
  }
  return setSessionList(
    map,
    sessionId,
    current.map((item, idx) => (idx === index ? { ...item, text } : item))
  );
}

export function moveInSession(
  map: PromptQueueMap,
  sessionId: string,
  from: number,
  to: number
): PromptQueueMap {
  const current = map[sessionId];
  if (
    !current ||
    from === to ||
    from < 0 ||
    to < 0 ||
    from >= current.length ||
    to >= current.length
  ) {
    return map;
  }
  const next = [...current];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return setSessionList(map, sessionId, next);
}

export function clearSessionQueue(map: PromptQueueMap, sessionId: string): PromptQueueMap {
  return setSessionList(map, sessionId, EMPTY_QUEUE);
}

export function usePromptQueue(opts: {
  sessionId: string;
  busy: boolean;
  attachments: ContextAttachment[];
  mode: SessionMode;
  sendPrompt: (text: string, attachments?: ContextAttachment[]) => void;
  steerPrompt: (text: string) => void;
  startSideChat?: (text: string) => void;
  setAttachments: React.Dispatch<React.SetStateAction<ContextAttachment[]>>;
}) {
  const [queuesBySession, setQueuesBySession] = useState<PromptQueueMap>({});
  const sendRef = useRef(opts.sendPrompt);
  sendRef.current = opts.sendPrompt;
  const queuedPrompts = getSessionQueue(queuesBySession, opts.sessionId);

  useEffect(() => {
    if (opts.busy) {
      return;
    }
    const { next } = dequeueForSession(queuesBySession, opts.sessionId);
    if (!next) {
      return;
    }
    setQueuesBySession((prev) => dequeueForSession(prev, opts.sessionId).restMap);
    sendRef.current(next.text, next.attachments);
  }, [opts.busy, opts.sessionId, queuesBySession]);

  return {
    queuedPrompts,
    sendOrQueue: (text: string, extra?: { steer?: boolean }) => {
      const trimmed = text.trim();
      if (/^\/(side|btw)\b/i.test(trimmed)) {
        opts.startSideChat?.(trimmed);
        return;
      }
      if (opts.busy && extra?.steer) {
        opts.steerPrompt(trimmed);
        return;
      }
      if (opts.busy) {
        if (trimmed) {
          setQueuesBySession((prev) =>
            enqueueForSession(prev, opts.sessionId, {
              text: trimmed,
              attachments: [...opts.attachments],
              mode: opts.mode,
            })
          );
          opts.setAttachments([]);
        }
        return;
      }
      sendRef.current(text);
    },
    removeQueuedPrompt: (index: number) =>
      setQueuesBySession((prev) => removeFromSession(prev, opts.sessionId, index)),
    editQueuedPrompt: (index: number, text: string) =>
      setQueuesBySession((prev) => editInSession(prev, opts.sessionId, index, text)),
    moveQueuedPrompt: (from: number, to: number) =>
      setQueuesBySession((prev) => moveInSession(prev, opts.sessionId, from, to)),
    clearQueue: (targetSessionId?: string) =>
      setQueuesBySession((prev) => clearSessionQueue(prev, targetSessionId ?? opts.sessionId)),
  };
}
