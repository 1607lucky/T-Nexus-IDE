export function isDoubleEnter(lastAt: number, now: number): boolean {
  return now - lastAt > 0 && now - lastAt < 450;
}

export function looksLikeCodePaste(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length < 24) {
    return false;
  }
  const lines = trimmed.split('\n').length;
  return lines >= 12 || trimmed.length >= 800;
}

export function extractMentionQuery(text: string): string | null {
  const match = /(?:^|\s)@([^\s@]*)$/.exec(text);
  return match ? match[1] : null;
}

export function extractSlashQuery(text: string): string | null {
  const match = /^\/([^\s/]*)$/.exec(text);
  return match ? match[1] : null;
}

interface SpeechRec {
  lang: string;
  start: () => void;
  stop: () => void;
  onresult: ((ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
}

type SpeechCtor = new () => SpeechRec;

function getSpeechCtor(): SpeechCtor | undefined {
  const win = window as unknown as {
    SpeechRecognition?: SpeechCtor;
    webkitSpeechRecognition?: SpeechCtor;
  };
  return win.SpeechRecognition ?? win.webkitSpeechRecognition;
}

export function isDictationSupported(): boolean {
  return typeof window !== 'undefined' && Boolean(getSpeechCtor());
}

export function startDictation(
  onText: (text: string) => void,
  onEnd?: () => void
): (() => void) | null {
  const Speech = getSpeechCtor();
  if (!Speech) {
    onEnd?.();
    return null;
  }
  const rec = new Speech();
  rec.lang = navigator.language || 'zh-CN';
  rec.onresult = (ev: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => {
    const text = ev.results[0]?.[0]?.transcript;
    if (text) {
      onText(text);
    }
  };
  rec.onend = () => onEnd?.();
  rec.onerror = () => onEnd?.();
  rec.start();
  return () => {
    try {
      rec.stop();
    } catch {
      // ignore stop errors when already ended
    }
  };
}

export interface ComposerKeyState {
  mentionOpen: boolean;
  slashOpen: boolean;
  suggestionCount: number;
  mentionIdx: number;
  slashIdx: number;
  slashCount: number;
}

export type ComposerKeyAction =
  | { type: 'none' }
  | { type: 'moveMention'; dir: number }
  | { type: 'pickMention' }
  | { type: 'moveSlash'; dir: number }
  | { type: 'pickSlash'; pin: boolean }
  | { type: 'closeMenus' }
  | { type: 'cycleMode' }
  | { type: 'openModeMenu' }
  | { type: 'cycleModel' }
  | { type: 'dictate' }
  | { type: 'submit'; steer: boolean }
  | { type: 'unfocus' };

export function resolveComposerKey(
  e: {
    key: string;
    shiftKey: boolean;
    metaKey: boolean;
    ctrlKey: boolean;
    altKey: boolean;
    code: string;
  },
  state: ComposerKeyState,
  lastEnterAt: number,
  now: number
): ComposerKeyAction {
  if (state.mentionOpen && state.suggestionCount > 0) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      return { type: 'moveMention', dir: e.key === 'ArrowDown' ? 1 : -1 };
    }
    if ((e.key === 'Enter' || e.key === 'Tab') && !e.shiftKey) {
      return { type: 'pickMention' };
    }
  }
  if (state.slashOpen && state.slashCount > 0) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      return { type: 'moveSlash', dir: e.key === 'ArrowDown' ? 1 : -1 };
    }
    if ((e.key === 'Enter' || e.key === 'Tab') && !e.shiftKey) {
      return { type: 'pickSlash', pin: e.altKey };
    }
  }
  if (e.key === 'Escape') {
    return state.mentionOpen || state.slashOpen ? { type: 'closeMenus' } : { type: 'unfocus' };
  }
  if (e.key === 'Tab' && e.shiftKey) {
    return { type: 'cycleMode' };
  }
  const mod = e.metaKey || e.ctrlKey;
  if (mod && e.key === '/') {
    return { type: 'cycleModel' };
  }
  if (mod && e.key === '.') {
    return { type: 'openModeMenu' };
  }
  if (mod && e.shiftKey && e.code === 'Space') {
    return { type: 'dictate' };
  }
  if (mod && e.key === 'Enter') {
    return { type: 'submit', steer: true };
  }
  if (e.key === 'Enter' && !e.shiftKey) {
    return { type: 'submit', steer: isDoubleEnter(lastEnterAt, now) };
  }
  return { type: 'none' };
}
