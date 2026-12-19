import React, { useEffect, useRef, useState } from 'react';
import { postToExtension } from '../services/vscode';
import { ContextAttachment, SessionMode, SlashCommandItem } from '../types';
import { ContextChips, handleDropImages, handlePasteImages, QueuedStrip } from './ContextChips';
import { QueueIcon, SendIcon, StopIcon } from './Icons';

interface ComposerProps {
  busy: boolean;
  mode: SessionMode;
  activeModel: string;
  models: string[];
  useCodebase: boolean;
  autoRun: boolean;
  estimatedTokens: number;
  attachments: ContextAttachment[];
  fileSuggestions: string[];
  slashCommands: SlashCommandItem[];
  queuedPrompts: string[];
  onModeChange: (mode: SessionMode) => void;
  onModelChange: (model: string) => void;
  onUseCodebaseChange: (val: boolean) => void;
  onAutoRunChange: (val: boolean) => void;
  onAddFile: (filePath: string) => void;
  onAddImage: (name: string, dataUrl: string) => void;
  onRemoveAttachment: (id: string) => void;
  onRemoveQueued: (index: number) => void;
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

function extractSlashQuery(text: string): string | null {
  const match = /^\/([^\s/]*)$/.exec(text);
  return match ? match[1] : null;
}

const SlashMenu: React.FC<{
  commands: SlashCommandItem[];
  onPick: (cmd: SlashCommandItem) => void;
}> = ({ commands, onPick }) => (
  <div className="tnexus-mention-menu" role="listbox">
    {commands.map((cmd) => (
      <button
        key={cmd.name}
        type="button"
        className="tnexus-mention-item tnexus-slash-item"
        onClick={() => onPick(cmd)}
      >
        <strong>/{cmd.name}</strong>
        <span className="tnexus-slash-desc">{cmd.description}</span>
      </button>
    ))}
  </div>
);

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
  estimatedTokens: number;
  canSend: boolean;
  onModeChange: (mode: SessionMode) => void;
  onModelChange: (model: string) => void;
  onUseCodebaseChange: (val: boolean) => void;
  onAutoRunChange: (val: boolean) => void;
  onSubmit: () => void;
  onStop: () => void;
}

const SendStopButtons: React.FC<{
  busy: boolean;
  canSend: boolean;
  onSubmit: () => void;
  onStop: () => void;
}> = ({ busy, canSend, onSubmit, onStop }) =>
  busy ? (
    <>
      {canSend && (
        <button type="button" className="tnexus-circle-btn" onClick={onSubmit} title="Queue">
          <QueueIcon size={13} />
        </button>
      )}
      <button
        type="button"
        className="tnexus-circle-btn tnexus-stop-circle"
        onClick={onStop}
        title="Stop"
      >
        <StopIcon size={10} />
      </button>
    </>
  ) : (
    <button
      type="button"
      className="tnexus-circle-btn tnexus-send-circle"
      disabled={!canSend}
      onClick={onSubmit}
      title="Send (Enter)"
    >
      <SendIcon size={14} />
    </button>
  );

const ComposerBar: React.FC<ComposerBarProps> = (p) => (
  <div className="tnexus-composer-bar">
    <div className="tnexus-mode-group">
      <select
        className="tnexus-select"
        value={p.mode}
        disabled={p.busy}
        onChange={(e) => p.onModeChange(e.target.value as SessionMode)}
      >
        <option value="agent">Agent</option>
        <option value="plan">Plan</option>
        <option value="debug">Debug</option>
        <option value="chat">Chat</option>
      </select>
      {p.models.length > 0 && (
        <select
          className="tnexus-select tnexus-model-select"
          value={p.activeModel}
          disabled={p.busy}
          title="Switch LLM model"
          onChange={(e) => p.onModelChange(e.target.value)}
        >
          {p.models.map((m) => (
            <option key={m} value={m}>
              {m}
            </option>
          ))}
        </select>
      )}
      {(p.mode === 'agent' || p.mode === 'debug') && (
        <label className="tnexus-toggle" title="Auto-run safe shell commands without confirmation">
          <input
            type="checkbox"
            checked={p.autoRun}
            onChange={(e) => p.onAutoRunChange(e.target.checked)}
          />
          <span>Auto</span>
        </label>
      )}
      {p.mode === 'chat' && (
        <label className="tnexus-toggle">
          <input
            type="checkbox"
            checked={p.useCodebase}
            onChange={(e) => p.onUseCodebaseChange(e.target.checked)}
          />
          <span>@Codebase</span>
        </label>
      )}
    </div>
    <div className="tnexus-composer-right">
      {p.estimatedTokens > 0 && (
        <span
          className="tnexus-token-badge"
          title={`Approximate session context: ~${p.estimatedTokens} tokens (~$${((p.estimatedTokens / 1_000_000) * 3).toFixed(4)} est.)`}
        >
          ~{p.estimatedTokens} tok · ~${((p.estimatedTokens / 1_000_000) * 3).toFixed(4)}
        </span>
      )}
      <SendStopButtons busy={p.busy} canSend={p.canSend} onSubmit={p.onSubmit} onStop={p.onStop} />
    </div>
  </div>
);

function syncPopupMenus(
  next: string,
  setSlashOpen: (v: boolean) => void,
  setMentionOpen: (v: boolean) => void
): void {
  const slashQ = extractSlashQuery(next);
  setSlashOpen(slashQ !== null);
  if (slashQ !== null) {
    setMentionOpen(false);
    postToExtension('commands/list', { query: slashQ });
    return;
  }
  const query = extractMentionQuery(next);
  setMentionOpen(query !== null);
  if (query !== null) {
    postToExtension('context/listFiles', { query });
  }
}

export const Composer: React.FC<ComposerProps> = (props) => {
  const [input, setInput] = useState('');
  const [mentionOpen, setMentionOpen] = useState(false);
  const [slashOpen, setSlashOpen] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  useFocusOnMessage(textareaRef);

  const handleChange = (next: string) => {
    setInput(next);
    syncPopupMenus(next, setSlashOpen, setMentionOpen);
  };

  const handlePickFile = (filePath: string) => {
    setInput((prev) => prev.replace(/(?:^|\s)@([^\s@]*)$/, (m) => (m.startsWith(' ') ? ' ' : '')));
    props.onAddFile(filePath);
    setMentionOpen(false);
    textareaRef.current?.focus();
  };

  const handlePickSlash = (cmd: SlashCommandItem) => {
    setInput(cmd.template);
    setSlashOpen(false);
    textareaRef.current?.focus();
  };

  const handleSubmit = () => {
    const trimmed = input.trim();
    const hasImages = props.attachments.some((a) => a.kind === 'image');
    if (!trimmed && (!hasImages || props.busy)) {
      return;
    }
    setMentionOpen(false);
    setSlashOpen(false);
    props.onSend(trimmed);
    setInput('');
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Escape' && (mentionOpen || slashOpen)) {
      setMentionOpen(false);
      setSlashOpen(false);
    } else if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSubmit();
    }
  };

  return (
    <footer
      className="tnexus-composer"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => handleDropImages(e, props.onAddImage)}
    >
      {props.queuedPrompts.length > 0 && (
        <QueuedStrip items={props.queuedPrompts} onRemove={props.onRemoveQueued} />
      )}
      <ContextChips attachments={props.attachments} onRemove={props.onRemoveAttachment} />
      {slashOpen && props.slashCommands.length > 0 && (
        <SlashMenu commands={props.slashCommands} onPick={handlePickSlash} />
      )}
      {mentionOpen && props.fileSuggestions.length > 0 && (
        <MentionMenu files={props.fileSuggestions} onPick={handlePickFile} />
      )}
      <textarea
        ref={textareaRef}
        className="tnexus-input"
        rows={3}
        placeholder={
          props.busy
            ? 'Type follow-up instruction to queue while running...'
            : 'Ask T-Nexus IDE... (@ file/git/diagnostics, / command, paste image)'
        }
        value={input}
        onChange={(e) => handleChange(e.target.value)}
        onPaste={(e) => handlePasteImages(e, props.onAddImage)}
        onKeyDown={onKeyDown}
      />
      <ComposerBar
        {...props}
        estimatedTokens={props.estimatedTokens + Math.ceil(input.length / 4)}
        canSend={Boolean(input.trim()) || props.attachments.some((a) => a.kind === 'image')}
        onSubmit={handleSubmit}
      />
    </footer>
  );
};
