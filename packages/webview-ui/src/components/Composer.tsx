import React, { useEffect, useRef, useState } from 'react';
import { postToExtension } from '../services/vscode';
import { ContextAttachment, SessionMode } from '../types';
import { ContextChips } from './ContextChips';

interface ComposerProps {
  busy: boolean;
  mode: SessionMode;
  activeModel: string;
  models: string[];
  useCodebase: boolean;
  autoRun: boolean;
  attachments: ContextAttachment[];
  fileSuggestions: string[];
  onModeChange: (mode: SessionMode) => void;
  onModelChange: (model: string) => void;
  onUseCodebaseChange: (val: boolean) => void;
  onAutoRunChange: (val: boolean) => void;
  onAddFile: (filePath: string) => void;
  onRemoveAttachment: (id: string) => void;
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

function extractMentionQuery(text: string): string | null {
  const match = /(?:^|\s)@([^\s@]*)$/.exec(text);
  return match ? match[1] : null;
}

const MentionMenu: React.FC<{ files: string[]; onPick: (file: string) => void }> = ({
  files,
  onPick,
}) => (
  <div className="tnexus-mention-menu" role="listbox">
    {files.map((file) => (
      <button key={file} type="button" className="tnexus-mention-item" onClick={() => onPick(file)}>
        @{file}
      </button>
    ))}
  </div>
);

interface ComposerBarProps {
  busy: boolean;
  mode: SessionMode;
  activeModel: string;
  models: string[];
  useCodebase: boolean;
  autoRun: boolean;
  canSend: boolean;
  onModeChange: (mode: SessionMode) => void;
  onModelChange: (model: string) => void;
  onUseCodebaseChange: (val: boolean) => void;
  onAutoRunChange: (val: boolean) => void;
  onSubmit: () => void;
  onStop: () => void;
}

const ComposerBar: React.FC<ComposerBarProps> = ({
  busy,
  mode,
  activeModel,
  models,
  useCodebase,
  autoRun,
  canSend,
  onModeChange,
  onModelChange,
  onUseCodebaseChange,
  onAutoRunChange,
  onSubmit,
  onStop,
}) => (
  <div className="tnexus-composer-bar">
    <div className="tnexus-mode-group">
      <select
        className="tnexus-select"
        value={mode}
        disabled={busy}
        onChange={(e) => onModeChange(e.target.value as SessionMode)}
      >
        <option value="agent">Agent</option>
        <option value="plan">Plan</option>
        <option value="chat">Chat</option>
      </select>
      {models.length > 0 && (
        <select
          className="tnexus-select tnexus-model-select"
          value={activeModel}
          disabled={busy}
          title="Switch LLM model"
          onChange={(e) => onModelChange(e.target.value)}
        >
          {models.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>
      )}
      {mode === 'agent' && (
        <label className="tnexus-toggle" title="Auto-run safe shell commands without confirmation">
          <input
            type="checkbox"
            checked={autoRun}
            onChange={(e) => onAutoRunChange(e.target.checked)}
          />
          <span>Auto</span>
        </label>
      )}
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
      <button type="button" className="tnexus-send" disabled={!canSend} onClick={onSubmit}>
        Send
      </button>
    )}
  </div>
);

export const Composer: React.FC<ComposerProps> = (props) => {
  const [input, setInput] = useState('');
  const [mentionOpen, setMentionOpen] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  useFocusOnMessage(textareaRef);

  const handleChange = (next: string) => {
    setInput(next);
    const query = extractMentionQuery(next);
    setMentionOpen(query !== null);
    if (query !== null) {
      postToExtension('context/listFiles', { query });
    }
  };

  const handlePickFile = (filePath: string) => {
    setInput((prev) => prev.replace(/(?:^|\s)@([^\s@]*)$/, (m) => (m.startsWith(' ') ? ' ' : '')));
    props.onAddFile(filePath);
    setMentionOpen(false);
    textareaRef.current?.focus();
  };

  const handleSubmit = () => {
    const trimmed = input.trim();
    if (!trimmed || props.busy) {
      return;
    }
    setMentionOpen(false);
    props.onSend(trimmed);
    setInput('');
  };

  return (
    <footer className="tnexus-composer">
      <ContextChips attachments={props.attachments} onRemove={props.onRemoveAttachment} />
      {mentionOpen && props.fileSuggestions.length > 0 && (
        <MentionMenu files={props.fileSuggestions} onPick={handlePickFile} />
      )}
      <textarea
        ref={textareaRef}
        className="tnexus-input"
        rows={3}
        placeholder="Ask T-Nexus IDE... (@ to attach file, Enter to send)"
        value={input}
        disabled={props.busy}
        onChange={(e) => handleChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && mentionOpen) {
            setMentionOpen(false);
          } else if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            handleSubmit();
          }
        }}
      />
      <ComposerBar
        busy={props.busy}
        mode={props.mode}
        activeModel={props.activeModel}
        models={props.models}
        useCodebase={props.useCodebase}
        autoRun={props.autoRun}
        canSend={Boolean(input.trim())}
        onModeChange={props.onModeChange}
        onModelChange={props.onModelChange}
        onUseCodebaseChange={props.onUseCodebaseChange}
        onAutoRunChange={props.onAutoRunChange}
        onSubmit={handleSubmit}
        onStop={props.onStop}
      />
    </footer>
  );
};
