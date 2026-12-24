import React, { useCallback, useMemo, useRef, useState } from 'react';
import { useT } from '../i18n';
import { postToHost } from '../services/host';
import { looksLikeCodePaste, resolveComposerKey } from '../composerKeys';
import { saveSessionDraft, useComposerInput } from './composerDrafts';
import { syncPopupMenus, useAutosize, useFocusOnMessage } from './composerHooks';
import { composerPlaceholderKey } from '../composerPlaceholder';
import { ContextAttachment, QueuedPrompt, SessionMode, SlashCommandItem } from '../types';
import {
  ContextChips,
  flattenMentionFiles,
  handleDropFiles,
  handlePasteFiles,
  MentionMenu,
  QueuedStrip,
  SlashMenu,
} from './ContextChips';
import { ComposerBar, cycleMode, cycleModel } from './ComposerBar';
import { useContextPopover } from './useContextPopover';
import { useComposerDrag } from './useComposerDrag';

interface ComposerProps {
  sessionId: string;
  targetPath?: string;
  userPrompts: string[];
  busy: boolean;
  mode: SessionMode;
  activeModel: string;
  models: string[];
  useCodebase: boolean;
  autoRun: boolean;
  permissionMode?: 'ask' | 'auto' | 'always';
  estimatedTokens: number;
  realPromptTokens?: number | null;
  contextWindow?: number | null;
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
  onAddFile: (filePath: string, content?: string) => void;
  onAddImage: (name: string, dataUrl: string) => void;
  onAddPaste: (content: string) => void;
  onRemoveAttachment: (id: string) => void;
  onRemoveQueued: (index: number) => void;
  onEditQueued: (index: number, text: string) => void;
  onMoveQueued: (from: number, to: number) => void;
  onSend: (text: string, opts?: { steer?: boolean }) => void;
  onStop: () => void;
  onAutoCompact?: () => void;
}

export const Composer: React.FC<ComposerProps> = (props) => {
  const t = useT();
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
  const openModeMenu = useCallback(() => setModeMenu(true), []);

  const { input, setInput, recording, toggleVoice, resetHistory, tryPromptHistory } =
    useComposerInput(props.sessionId, props.userPrompts, textareaRef, openModeMenu);

  const orderedMentions = useMemo(
    () => flattenMentionFiles(props.fileSuggestions),
    [props.fileSuggestions]
  );
  const conversationMeterTokens =
    props.realPromptTokens ?? props.estimatedTokens + Math.ceil(input.length / 4);
  const contextPopover = useContextPopover(conversationMeterTokens, props.contextWindow);

  useFocusOnMessage(textareaRef);
  useAutosize(textareaRef, input);

  const handleChange = (next: string) => {
    setInput(next);
    resetHistory();
    setMentionIdx(0);
    setSlashIdx(0);
    syncPopupMenus(next, setSlashOpen, setMentionOpen, props.targetPath);
  };

  const handlePickFile = (filePath: string) => {
    if (filePath.endsWith('/')) {
      setInput((prev) =>
        prev.replace(/(?:^|\s)@([^\s@]*)$/, (m) => `${m.startsWith(' ') ? ' ' : ''}@${filePath}`)
      );
      postToHost('context/listFiles', { query: filePath, targetPath: props.targetPath ?? '' });
      textareaRef.current?.focus();
      return;
    }
    setInput((prev) => prev.replace(/(?:^|\s)@([^\s@]*)$/, (m) => (m.startsWith(' ') ? ' ' : '')));
    props.onAddFile(filePath);
    setMentionOpen(false);
    textareaRef.current?.focus();
  };

  const handlePickSlash = (cmd: SlashCommandItem, pin = false) => {
    if (pin && (cmd.description.startsWith('Skill') || cmd.description.startsWith('[Skill]'))) {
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
    const hasContent = props.attachments.some((a) => Boolean(a.content));
    if (!trimmed && !hasImages && !hasContent) {
      return;
    }
    setMentionOpen(false);
    setSlashOpen(false);
    resetHistory();
    props.onSend(trimmed, { steer });
    setInput('');
    saveSessionDraft(props.sessionId, '');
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
    if (tryPromptHistory(e, mentionOpen || slashOpen)) {
      return;
    }
    const action = resolveComposerKey(
      e,
      {
        mentionOpen,
        slashOpen,
        suggestionCount: orderedMentions.length,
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
      setMentionIdx((i) => (i + action.dir + orderedMentions.length) % orderedMentions.length);
    } else if (action.type === 'pickMention') {
      handlePickFile(orderedMentions[mentionIdx] ?? orderedMentions[0]);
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
      toggleVoice();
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

  const { dragging, onDragOver, onDragLeave, onDrop } = useComposerDrag(
    props.onAddImage,
    props.onAddFile
  );

  return (
    <footer
      className="tnexus-composer"
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      {props.queuedPrompts.length > 0 && (
        <QueuedStrip
          items={props.queuedPrompts}
          onRemove={props.onRemoveQueued}
          onEdit={props.onEditQueued}
          onMove={props.onMoveQueued}
          onSteer={(idx) => {
            const item = props.queuedPrompts[idx];
            if (!item?.text.trim()) {
              return;
            }
            props.onRemoveQueued(idx);
            props.onSend(item.text, { steer: true });
          }}
        />
      )}
      {slashOpen && props.slashCommands.length > 0 && (
        <SlashMenu
          commands={props.slashCommands}
          activeIndex={slashIdx}
          onPick={(cmd) => handlePickSlash(cmd, false)}
        />
      )}
      {mentionOpen && orderedMentions.length > 0 && (
        <MentionMenu
          files={props.fileSuggestions}
          activeIndex={mentionIdx}
          onPick={handlePickFile}
        />
      )}
      <div
        className={`tnexus-composer-card${dragging ? ' dragging' : ''}${props.busy ? ' busy' : ''}`}
      >
        {dragging && <div className="tnexus-drop-overlay">松开以添加图片或文件到上下文</div>}
        {(props.mode === 'custom' || props.pinnedSkill) && (
          <div className="tnexus-composer-tools">
            {props.pinnedSkill && (
              <span className="tnexus-skill-badge">
                <span>/{props.pinnedSkill}</span>
                <button
                  type="button"
                  className="tnexus-chip-rm"
                  aria-label="取消固定技能"
                  onClick={() => props.onPinnedSkillChange('')}
                >
                  ×
                </button>
              </span>
            )}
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
        <ContextChips
          attachments={props.attachments}
          onRemove={props.onRemoveAttachment}
          onExpandPaste={(att) => {
            if (att.content) {
              setInput((prev) => (prev ? `${prev}\n${att.content}` : (att.content ?? '')));
              props.onRemoveAttachment(att.id);
              textareaRef.current?.focus();
            }
          }}
        />
        <textarea
          ref={textareaRef}
          className="tnexus-input"
          rows={1}
          placeholder={t(
            composerPlaceholderKey({
              mode: props.mode,
              hasHistory: props.hasHistory,
              busy: props.busy,
              pendingReview: props.pendingReview,
            })
          )}
          value={input}
          onChange={(e) => handleChange(e.target.value)}
          onPaste={(e) => {
            if (handlePasteFiles(e, props.onAddImage, props.onAddFile)) {
              return;
            }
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
              e.target.value = '';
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
          estimatedTokens={conversationMeterTokens}
          contextWindow={props.contextWindow}
          usageLabel={props.usageLabel}
          canSend={
            Boolean(input.trim()) ||
            props.attachments.some((a) => a.kind === 'image' || Boolean(a.content))
          }
          recording={recording}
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
          onSteer={() => handleSubmit(true)}
          onStop={props.onStop}
          onMention={() => handleChange(`${input}${input.endsWith(' ') || !input ? '@' : ' @'}`)}
          onAttach={() => fileRef.current?.click()}
          onVoice={toggleVoice}
          onAutoCompact={props.onAutoCompact}
          contextOpen={contextPopover.open}
          onToggleContext={contextPopover.toggle}
        />
        {contextPopover.node}
      </div>
    </footer>
  );
};
