import React, { useEffect, useRef, useState } from 'react';
import { SessionMode } from '../types';

interface ComposerProps {
  busy: boolean;
  mode: SessionMode;
  useCodebase: boolean;
  onModeChange: (mode: SessionMode) => void;
  onUseCodebaseChange: (val: boolean) => void;
  onSend: (text: string) => void;
  onStop: () => void;
}

function useFocusOnMessage(ref: React.RefObject<HTMLTextAreaElement>): void {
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

export const Composer: React.FC<ComposerProps> = ({
  busy,
  mode,
  useCodebase,
  onModeChange,
  onUseCodebaseChange,
  onSend,
  onStop,
}) => {
  const [input, setInput] = useState('');
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  useFocusOnMessage(textareaRef);

  const handleSubmit = () => {
    const trimmed = input.trim();
    if (!trimmed || busy) {
      return;
    }
    onSend(trimmed);
    setInput('');
  };

  return (
    <footer className="tnexus-composer">
      <textarea
        ref={textareaRef}
        className="tnexus-input"
        rows={3}
        placeholder="Ask T-Nexus IDE... (Enter to send, Shift+Enter for newline)"
        value={input}
        disabled={busy}
        onChange={(e) => setInput(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            handleSubmit();
          }
        }}
      />
      <div className="tnexus-composer-bar">
        <div className="tnexus-mode-group">
          <select
            className="tnexus-select"
            value={mode}
            disabled={busy}
            onChange={(e) => onModeChange(e.target.value as SessionMode)}
          >
            <option value="agent">Agent</option>
            <option value="chat">Chat</option>
          </select>
          {mode === 'chat' && (
            <label className="tnexus-toggle">
              <input
                type="checkbox"
                checked={useCodebase}
                onChange={(e) => onUseCodebaseChange(e.target.checked)}
              />
              <span>@Codebase</span>
            </label>
          )}
        </div>
        {busy ? (
          <button type="button" className="tnexus-stop" onClick={onStop}>
            Stop
          </button>
        ) : (
          <button
            type="button"
            className="tnexus-send"
            disabled={!input.trim()}
            onClick={handleSubmit}
          >
            Send
          </button>
        )}
      </div>
    </footer>
  );
};
