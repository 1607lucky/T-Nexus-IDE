import React, { useEffect } from 'react';
import { postToHost } from '../services/host';
import { extractMentionQuery, extractSlashQuery } from '../composerKeys';

/** Focuses the composer textarea when the host requests it (`ui/focusInput`). */
export function useFocusOnMessage(ref: React.RefObject<HTMLTextAreaElement>): void {
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.data?.type === 'ui/focusInput') {
        ref.current?.focus();
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [ref]);
}

/** Opens the slash/mention popup that matches the current draft text. */
export function syncPopupMenus(
  next: string,
  setSlashOpen: (v: boolean) => void,
  setMentionOpen: (v: boolean) => void,
  targetPath?: string
): void {
  const slashQ = extractSlashQuery(next);
  setSlashOpen(slashQ !== null);
  if (slashQ !== null) {
    setMentionOpen(false);
    postToHost('commands/list', { query: slashQ, targetPath: targetPath ?? '' });
    return;
  }
  const query = extractMentionQuery(next);
  setMentionOpen(query !== null);
  if (query !== null) {
    postToHost('context/listFiles', { query, targetPath: targetPath ?? '' });
  }
}

/** Auto-grows the textarea with the draft text, clamped to 220px. */
export function useAutosize(ref: React.RefObject<HTMLTextAreaElement>, value: string): void {
  useEffect(() => {
    const el = ref.current;
    if (!el) {
      return;
    }
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [ref, value]);
}
