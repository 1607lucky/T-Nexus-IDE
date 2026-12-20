import React, { useEffect, useRef, useState } from 'react';
import { useT } from '../i18n';
import { postToExtension } from '../services/vscode';
import {
  extractMentionQuery,
  extractSlashQuery,
  looksLikeCodePaste,
  resolveComposerKey,
  startDictation,
} from '../composerKeys';
import { composerPlaceholderKey } from '../composerPlaceholder';
import { ContextAttachment, QueuedPrompt, SessionMode, SlashCommandItem } from '../types';
import {
  ContextChips,
  handleDropFiles,
  handlePasteImages,
  MentionMenu,
  QueuedStrip,
  SlashMenu,
} from './ContextChips';
import { ComposerBar, cycleMode, cycleModel } from './ComposerBar';

interface ComposerProps {
  busy: boolean;
  mode: SessionMode;
  activeModel: string;
  models: string[];
  useCodebase: boolean;
  autoRun: boolean;
  permissionMode?: 'ask' | 'auto' | 'always';
  estimatedTokens: number;
  usageLabel?: string;
  attachments: ContextAttachment[];
  fileSuggestions: string[];
  slashCommands: SlashCommandItem[];
  queuedPrompts: QueuedPrompt[];
  maxMode: boolean;
  reasoning: string;
  customPrompt: string;
  pinnedSkill: string;
  hasHistory: boolean;
  pendingReview: boolean;
  onModeChange: (mode: SessionMode) => void;
  onModelChange: (model: string) => void;
  onUseCodebaseChange: (val: boolean) => void;
  onAutoRunChange: (val: boolean) => void;
  onPermissionModeChange?: (mode: 'ask' | 'auto' | 'always') => void;
  onMaxModeChange: (val: boolean) => void;
  onReasoningChange: (val: string) => void;
  onCustomPromptChange: (val: string) => void;
  onPinnedSkillChange: (val: string) => void;
  onAddFile: (filePath: string) => void;
  onAddImage: (name: string, dataUrl: string) => void;
  onAddPaste: (content: string) => void;
  onRemoveAttachment: (id: string) => void;
  onRemoveQueued: (index: number) => void;
  onEditQueued: (index: number, text: string) => void;
  onMoveQueued: (from: number, to: number) => void;
  onSend: (text: string, opts?: { steer?: boolean }) => void;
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

function useAutosize(ref: React.RefObject<HTMLTextAreaElement>, value: string): void {
  useEffect(() => {
    const el = ref.current;
    if (!el) {
      return;
    }
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 220)}px`;
  }, [ref, value]);
}

export const Composer: React.FC<ComposerProps> = (props) => {
  const t = useT();
  const [input, setInput] = useState('');
  const [mentionOpen, setMentionOpen] = useState(false);
  const [slashOpen, setSlashOpen] = useState(false);
  const [mentionIdx, setMentionIdx] = useState(0);
  const [slashIdx, setSlashIdx] = useState(0);
  const [modeMenu, setModeMenu] = useState(false);
  const lastEnterAt = useRef(0);
  const pasteAsText = useRef(false);
  const composingRef = useRef(false);
  const compEndAt = useRef(0);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  useFocusOnMessage(textareaRef);
  useAutosize(textareaRef, input);

  useEffect(() => {
    const onMenu = () => setModeMenu(true);
    window.addEventListener('tnexus-mode-menu', onMenu);
    return () => window.removeEventListener('tnexus-mode-menu', onMenu);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && (mentionOpen || slashOpen)) {
        setMentionOpen(false);
        setSlashOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mentionOpen, slashOpen]);

  const handleChange = (next: string) => {
    setInput(next);
    setMentionIdx(0);
    setSlashIdx(0);
    syncPopupMenus(next, setSlashOpen, setMentionOpen);
  };

  const handlePickFile = (filePath: string) => {
    if (filePath.endsWith('/')) {
      setInput((prev) =>
        prev.replace(/(?:^|\s)@([^\s@]*)$/, (m) => `${m.startsWith(' ') ? ' ' : ''}@${filePath}`)
      );
      postToExtension('context/listFiles', { query: filePath });
      textareaRef.current?.focus();
      return;
    }
    setInput((prev) => prev.replace(/(?:^|\s)@([^\s@]*)$/, (m) => (m.startsWith(' ') ? ' ' : '')));
    props.onAddFile(filePath);
    setMentionOpen(false);
    textareaRef.current?.focus();
  };

  const handlePickSlash = (cmd: SlashCommandItem, pin = false) => {
    if (pin && cmd.description.startsWith('Skill')) {
      props.onPinnedSkillChange(cmd.name);
      props.onModeChange('custom');
      setInput('');
    } else {
      setInput(cmd.template.replace(/\$ARGUMENTS/g, '').replace(/\$\{input\}/g, ''));
    }
    setSlashOpen(false);
    textareaRef.current?.focus();
  };

  const handleSubmit = (steer = false) => {
    const trimmed = input.trim();
    const hasImages = props.attachments.some((a) => a.kind === 'image');
    const hasPaste = props.attachments.some(
      (a) => a.kind === 'snippet' && a.filePath === 'clipboard'
    );
    if (!trimmed && !hasImages && !hasPaste) {
      return;
    }
    setMentionOpen(false);
    setSlashOpen(false);
    props.onSend(trimmed, { steer });
    setInput('');
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (
      e.nativeEvent.isComposing ||
      e.keyCode === 229 ||
      composingRef.current ||
      (e.key === 'Enter' && Date.now() - compEndAt.current < 80)
    ) {
      return;
    }
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'v') {
      pasteAsText.current = e.shiftKey;
    }
    const action = resolveComposerKey(
      e,
      {
        mentionOpen,
        slashOpen,
        suggestionCount: props.fileSuggestions.length,
        mentionIdx,
        slashIdx,
        slashCount: props.slashCommands.length,
      },
      lastEnterAt.current,
      Date.now()
    );
    if (action.type === 'none') {
      return;
    }
    e.preventDefault();
    if (action.type === 'moveMention') {
      setMentionIdx(
        (i) => (i + action.dir + props.fileSuggestions.length) % props.fileSuggestions.length
      );
    } else if (action.type === 'pickMention') {
      handlePickFile(props.fileSuggestions[mentionIdx] ?? props.fileSuggestions[0]);
    } else if (action.type === 'moveSlash') {
      setSlashIdx(
        (i) => (i + action.dir + props.slashCommands.length) % props.slashCommands.length
      );
    } else if (action.type === 'pickSlash') {
      handlePickSlash(props.slashCommands[slashIdx] ?? props.slashCommands[0], action.pin);
    } else if (action.type === 'closeMenus') {
      setMentionOpen(false);
      setSlashOpen(false);
    } else if (action.type === 'unfocus') {
      textareaRef.current?.blur();
    } else if (action.type === 'cycleMode') {
      props.onModeChange(cycleMode(props.mode, 1));
    } else if (action.type === 'openModeMenu') {
      setModeMenu(true);
    } else if (action.type === 'cycleModel') {
      props.onModelChange(cycleModel(props.models, props.activeModel, 1));
    } else if (action.type === 'dictate') {
      startDictation((text) => setInput((prev) => `${prev} ${text}`.trim()));
    } else if (action.type === 'submit') {
      lastEnterAt.current = Date.now();
      if (action.steer && props.busy && !input.trim()) {
        const queued = props.queuedPrompts[props.queuedPrompts.length - 1];
        if (!queued) {
          return;
        }
        props.onRemoveQueued(props.queuedPrompts.length - 1);
        props.onSend(queued.text, { steer: true });
        return;
      }
      handleSubmit(action.steer);
    }
  };

  const [dragging, setDragging] = useState(false);
  return (
    <footer
      className="tnexus-composer"
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragging(false);
      }}
      onDrop={(e) => {
        setDragging(false);
        handleDropFiles(e, props.onAddImage, props.onAddFile);
      }}
    >
      {props.queuedPrompts.length > 0 && (
        <QueuedStrip
          items={props.queuedPrompts}
          onRemove={props.onRemoveQueued}
          onEdit={props.onEditQueued}
          onMove={props.onMoveQueued}
        />
      )}
      {slashOpen && props.slashCommands.length > 0 && (
        <SlashMenu
          commands={props.slashCommands}
          activeIndex={slashIdx}
          onPick={(cmd) => handlePickSlash(cmd, false)}
        />
      )}
      {mentionOpen && props.fileSuggestions.length > 0 && (
        <MentionMenu
          files={props.fileSuggestions}
          activeIndex={mentionIdx}
          onPick={handlePickFile}
        />
      )}
      <div className={`tnexus-composer-card${dragging ? ' dragging' : ''}`}>
        {(props.mode === 'custom' || props.pinnedSkill) && (
          <div className="tnexus-composer-tools">
            {props.pinnedSkill && <span className="tnexus-skill-badge">/{props.pinnedSkill}</span>}
            {props.mode === 'custom' && (
              <input
                className="tnexus-history-search"
                placeholder={t('customPrompt')}
                value={props.customPrompt}
                onChange={(e) => props.onCustomPromptChange(e.target.value)}
              />
            )}
          </div>
        )}
        <ContextChips attachments={props.attachments} onRemove={props.onRemoveAttachment} />
        <textarea
          ref={textareaRef}
          className="tnexus-input"
          rows={1}
          placeholder={t(
            composerPlaceholderKey({
              mode: props.mode,
              hasHistory: props.hasHistory,
              pendingReview: props.pendingReview,
            })
          )}
          value={input}
          onChange={(e) => handleChange(e.target.value)}
          onPaste={(e) => {
            handlePasteImages(e, props.onAddImage);
            const asText = pasteAsText.current;
            pasteAsText.current = false;
            if (e.defaultPrevented || asText) {
              return;
            }
            const text = e.clipboardData.getData('text');
            if (looksLikeCodePaste(text)) {
              e.preventDefault();
              props.onAddPaste(text);
            }
          }}
          onCompositionStart={() => {
            composingRef.current = true;
          }}
          onCompositionEnd={() => {
            composingRef.current = false;
            compEndAt.current = Date.now();
          }}
          onKeyDown={onKeyDown}
        />
        <input
          ref={fileRef}
          type="file"
          hidden
          multiple
          onChange={(e) => {
            if (e.target.files) {
              handleDropFiles(
                {
                  preventDefault() {},
                  dataTransfer: { files: e.target.files },
                } as React.DragEvent<HTMLElement>,
                props.onAddImage,
                props.onAddFile
              );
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
          permissionMode={props.permissionMode}
          maxMode={props.maxMode}
          reasoning={props.reasoning}
          estimatedTokens={props.estimatedTokens + Math.ceil(input.length / 4)}
          usageLabel={props.usageLabel}
          canSend={
            Boolean(input.trim()) ||
            props.attachments.some((a) => a.kind === 'image' || a.filePath === 'clipboard')
          }
          modeMenuOpen={modeMenu}
          onModeMenuOpenChange={setModeMenu}
          onModeChange={props.onModeChange}
          onModelChange={props.onModelChange}
          onUseCodebaseChange={props.onUseCodebaseChange}
          onAutoRunChange={props.onAutoRunChange}
          onPermissionModeChange={props.onPermissionModeChange}
          onMaxModeChange={props.onMaxModeChange}
          onReasoningChange={props.onReasoningChange}
          onSubmit={() => handleSubmit(false)}
          onStop={props.onStop}
          onMention={() => handleChange(`${input}${input.endsWith(' ') || !input ? '@' : ' @'}`)}
          onAttach={() => fileRef.current?.click()}
          onVoice={() => startDictation((text) => setInput((prev) => `${prev} ${text}`.trim()))}
          onCompact={() => props.onSend('/compact')}
        />
      </div>
    </footer>
  );
};
