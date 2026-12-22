import React, { useEffect, useRef, useState } from 'react';
import { startDictation } from '../composerKeys';

const DRAFTS_STORAGE_KEY = 'tnexus-composer-drafts';
const MAX_DRAFTS = 40;

function readDraftMap(): Record<string, string> {
  try {
    const raw = localStorage.getItem(DRAFTS_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, string>) : {};
  } catch {
    return {};
  }
}

export function loadSessionDraft(sessionId: string): string {
  if (!sessionId) {
    return '';
  }
  return readDraftMap()[sessionId] ?? '';
}

export function saveSessionDraft(sessionId: string, text: string): void {
  if (!sessionId) {
    return;
  }
  try {
    const map = readDraftMap();
    if (!text) {
      delete map[sessionId];
    } else {
      map[sessionId] = text;
      const keys = Object.keys(map);
      if (keys.length > MAX_DRAFTS) {
        for (const k of keys.slice(0, keys.length - MAX_DRAFTS)) {
          delete map[k];
        }
      }
    }
    localStorage.setItem(DRAFTS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}

export function useComposerInput(
  sessionId: string,
  userPrompts: string[],
  textareaRef: React.RefObject<HTMLTextAreaElement>,
  onOpenModeMenu: () => void
) {
  const [input, setInput] = useState(() => loadSessionDraft(sessionId));
  const [recording, setRecording] = useState(false);
  const stopDictationRef = useRef<(() => void) | null>(null);
  const historyIdxRef = useRef(-1);
  const savedDraftRef = useRef('');
  const syncedSessionRef = useRef(sessionId);

  useEffect(() => {
    if (syncedSessionRef.current !== sessionId) {
      syncedSessionRef.current = sessionId;
      setInput(loadSessionDraft(sessionId));
      historyIdxRef.current = -1;
      savedDraftRef.current = '';
      return;
    }
    saveSessionDraft(sessionId, input);
  }, [sessionId, input]);

  useEffect(() => {
    const onRecall = (e: Event) => {
      const detail = (e as CustomEvent<{ text?: string }>).detail;
      if (typeof detail?.text === 'string') {
        setInput(detail.text);
        historyIdxRef.current = -1;
        window.setTimeout(() => {
          const el = textareaRef.current;
          if (el) {
            el.focus();
            el.setSelectionRange(el.value.length, el.value.length);
          }
        }, 0);
      }
    };
    window.addEventListener('tnexus-mode-menu', onOpenModeMenu);
    window.addEventListener('tnexus-recall-draft', onRecall);
    return () => {
      window.removeEventListener('tnexus-mode-menu', onOpenModeMenu);
      window.removeEventListener('tnexus-recall-draft', onRecall);
    };
  }, [onOpenModeMenu, textareaRef]);

  useEffect(
    () => () => {
      stopDictationRef.current?.();
    },
    []
  );

  const toggleVoice = () => {
    if (recording) {
      stopDictationRef.current?.();
      stopDictationRef.current = null;
      setRecording(false);
      return;
    }
    setRecording(true);
    stopDictationRef.current = startDictation(
      (text) => setInput((prev) => `${prev} ${text}`.trim()),
      () => {
        stopDictationRef.current = null;
        setRecording(false);
      }
    );
  };

  const resetHistory = () => {
    historyIdxRef.current = -1;
  };

  const tryPromptHistory = (
    e: React.KeyboardEvent<HTMLTextAreaElement>,
    menusOpen: boolean
  ): boolean => {
    if (menusOpen || userPrompts.length === 0) {
      return false;
    }
    const el = textareaRef.current;
    if (
      e.key === 'ArrowUp' &&
      (!input || (el && el.selectionStart === 0 && el.selectionEnd === 0))
    ) {
      e.preventDefault();
      if (historyIdxRef.current === -1) {
        savedDraftRef.current = input;
      }
      const nextIdx = Math.min(userPrompts.length - 1, historyIdxRef.current + 1);
      historyIdxRef.current = nextIdx;
      setInput(userPrompts[userPrompts.length - 1 - nextIdx] ?? '');
      return true;
    }
    if (e.key === 'ArrowDown' && historyIdxRef.current >= 0) {
      e.preventDefault();
      const nextIdx = historyIdxRef.current - 1;
      historyIdxRef.current = nextIdx;
      setInput(
        nextIdx < 0 ? savedDraftRef.current : (userPrompts[userPrompts.length - 1 - nextIdx] ?? '')
      );
      return true;
    }
    return false;
  };

  return { input, setInput, recording, toggleVoice, resetHistory, tryPromptHistory };
}
