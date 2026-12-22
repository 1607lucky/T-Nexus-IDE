import { useEffect, useMemo, useState } from 'react';
import { messageMatchesFind } from '../messageFind';
import { ChatMessage } from '../types';

export function useConversationFind(
  sessionId: string,
  messages: ChatMessage[],
  scrollRef: React.RefObject<HTMLDivElement>
) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'f') {
        e.preventDefault();
        setOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  useEffect(() => {
    setOpen(false);
    setQuery('');
    setIndex(0);
  }, [sessionId]);

  const matchIds = useMemo(() => {
    const q = query.trim();
    if (!q) {
      return [] as string[];
    }
    return messages.filter((m) => messageMatchesFind(m, q)).map((m) => m.id);
  }, [messages, query]);

  const matchSet = useMemo(() => new Set(matchIds), [matchIds]);
  const activeIndex = matchIds.length > 0 ? index % matchIds.length : 0;
  const activeId = matchIds[activeIndex] ?? null;

  useEffect(() => {
    if (!activeId) {
      return;
    }
    const el = scrollRef.current?.querySelector(`[data-msg-id="${activeId}"]`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [activeId, scrollRef]);

  return {
    open,
    query,
    matchCount: matchIds.length,
    matchSet,
    activeIndex,
    activeId,
    setQuery: (next: string) => {
      setQuery(next);
      setIndex(0);
    },
    step: (dir: 1 | -1) => {
      if (matchIds.length > 0) {
        setIndex((i) => (i + dir + matchIds.length) % matchIds.length);
      }
    },
    close: () => {
      setOpen(false);
      setQuery('');
      setIndex(0);
    },
  };
}
