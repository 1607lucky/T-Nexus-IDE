import { useCallback, useEffect, useRef, useState } from 'react';

export function useAutoScroll(deps: {
  sessionId: string;
  messageCount: number;
  lastMessageLen: number;
  pendingApprovalCount: number;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);
  const programmaticRef = useRef(false);
  const lastTopRef = useRef(0);
  const rafRef = useRef<number | null>(null);
  const [showJump, setShowJump] = useState(false);

  const scrollToBottom = useCallback(() => {
    const el = scrollRef.current;
    if (!el) {
      return;
    }
    programmaticRef.current = true;
    el.scrollTop = el.scrollHeight;
    lastTopRef.current = el.scrollTop;
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
    }
    rafRef.current = window.requestAnimationFrame(() => {
      const target = scrollRef.current;
      if (target && stickRef.current) {
        target.scrollTop = target.scrollHeight;
        lastTopRef.current = target.scrollTop;
      }
      programmaticRef.current = false;
      rafRef.current = null;
    });
  }, []);

  const jumpToBottom = useCallback(() => {
    stickRef.current = true;
    setShowJump(false);
    scrollToBottom();
  }, [scrollToBottom]);

  const onScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el || programmaticRef.current) {
      return;
    }
    const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
    const movedUp = el.scrollTop < lastTopRef.current - 2;
    lastTopRef.current = el.scrollTop;

    if (dist <= 24) {
      stickRef.current = true;
      setShowJump(false);
    } else if (movedUp && dist > 32) {
      stickRef.current = false;
      setShowJump(true);
    }
  }, []);

  useEffect(() => {
    stickRef.current = true;
    setShowJump(false);
    scrollToBottom();
  }, [deps.sessionId, scrollToBottom]);

  useEffect(() => {
    if (stickRef.current) {
      scrollToBottom();
    }
  }, [deps.messageCount, deps.lastMessageLen, deps.pendingApprovalCount, scrollToBottom]);

  useEffect(() => {
    const scrollEl = scrollRef.current;
    const contentEl = contentRef.current;
    if (!scrollEl || typeof ResizeObserver === 'undefined') {
      return;
    }
    const observer = new ResizeObserver(() => {
      if (stickRef.current) {
        scrollToBottom();
      }
    });
    observer.observe(scrollEl);
    if (contentEl) {
      observer.observe(contentEl);
    }
    return () => observer.disconnect();
  }, [deps.sessionId, deps.messageCount, scrollToBottom]);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
      }
    };
  }, []);

  return { scrollRef, contentRef, showJump, onScroll, jumpToBottom };
}
