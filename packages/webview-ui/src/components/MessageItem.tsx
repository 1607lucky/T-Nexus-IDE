import React, { useState } from 'react';
import { useT } from '../i18n';
import { postToHost } from '../services/host';
import { ChatMessage } from '../types';
import { BugIcon, CopyIcon, EditIcon, ForkIcon, RetryIcon, UndoIcon } from './Icons';
import { AssistantText, MessageBlocks } from './MessageBlocks';
import { MessageSources } from './MessageSources';
import { TaskStatus } from './TaskStatus';

interface MessageItemProps {
  message: ChatMessage;
  busy: boolean;
  debugMode?: boolean;
  findMatch?: boolean;
  findActive?: boolean;
  onApprove: (
    approvalId: string,
    approved: boolean,
    reason?: string,
    managedRetry?: boolean
  ) => void;
  onEdit: (messageId: string, nextContent: string) => void;
  onRecall?: (messageId: string) => void;
  onRetry: (messageId: string) => void;
  onContinue?: (messageId: string) => void;
  onStop?: () => void;
  onFork: (messageId: string) => void;
  onAnswer: (questionId: string, answer: string) => void;
  onBuildPlan: (markdown: string) => void;
}

const InlineEditor: React.FC<{
  initialValue: string;
  onSave: (val: string) => void;
  onCancel: () => void;
}> = ({ initialValue, onSave, onCancel }) => {
  const t = useT();
  const [draft, setDraft] = useState(initialValue);
  return (
    <div className="tnexus-edit-box">
      <textarea
        className="tnexus-input"
        rows={3}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) {
            return;
          }
          if (e.key === 'Escape') {
            onCancel();
          } else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && draft.trim()) {
            e.preventDefault();
            onSave(draft);
          }
        }}
      />
      <div className="tnexus-edit-actions">
        <button
          type="button"
          className="tnexus-code-btn tnexus-code-apply"
          disabled={!draft.trim()}
          onClick={() => onSave(draft)}
        >
          {t('saveAndSend')}
        </button>
        <button type="button" className="tnexus-code-btn" onClick={onCancel}>
          {t('cancel')}
        </button>
      </div>
    </div>
  );
};

const MessageHeader: React.FC<{
  message: ChatMessage;
  busy: boolean;
  editing: boolean;
  onStartEdit: () => void;
  onRecall?: () => void;
  onRetry: () => void;
  onFork: () => void;
}> = ({ message, busy, editing, onStartEdit, onRecall, onRetry, onFork }) => {
  const t = useT();
  const [copied, setCopied] = useState(false);
  if (editing || (busy && message.role !== 'user')) {
    return null;
  }
  const handleCopy = () => {
    void navigator.clipboard.writeText(message.content);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  };
  return (
    <div className="tnexus-msg-head">
      <div className="tnexus-msg-actions">
        {message.role === 'user' && onRecall && (
          <button
            type="button"
            className="tnexus-icon-btn tnexus-icon-sm"
            onClick={onRecall}
            title="撤回编辑"
            aria-label="撤回编辑"
          >
            <UndoIcon size={12} />
          </button>
        )}
        {message.role === 'user' && !onRecall && !busy && (
          <button
            type="button"
            className="tnexus-icon-btn tnexus-icon-sm"
            onClick={onStartEdit}
            title={t('editTitle')}
            aria-label={t('editTitle')}
          >
            <EditIcon size={12} />
          </button>
        )}
        {message.role === 'assistant' && !message.streaming && (
          <button
            type="button"
            className="tnexus-icon-btn tnexus-icon-sm"
            onClick={onRetry}
            title={t('retryTitle')}
            aria-label={t('retryTitle')}
          >
            <RetryIcon size={12} />
          </button>
        )}
        {!busy && (
          <button
            type="button"
            className="tnexus-icon-btn tnexus-icon-sm"
            onClick={onFork}
            title={t('forkTitle')}
            aria-label={t('forkTitle')}
          >
            <ForkIcon size={12} />
          </button>
        )}
        <button
          type="button"
          className="tnexus-icon-btn tnexus-icon-sm"
          onClick={handleCopy}
          title={copied ? t('copied') : t('copy')}
          aria-label={copied ? t('copied') : t('copy')}
        >
          {copied ? <span style={{ fontSize: 11 }}>✓</span> : <CopyIcon size={12} />}
        </button>
        {message.role === 'assistant' && !message.streaming && (
          <button
            type="button"
            className="tnexus-icon-btn tnexus-icon-sm"
            onClick={() =>
              window.dispatchEvent(
                new CustomEvent('tnexus-open-feedback', {
                  detail: { messageId: message.id, error: message.error },
                })
              )
            }
            title="反馈此回复的问题"
            aria-label="反馈此回复的问题"
          >
            <BugIcon size={12} />
          </button>
        )}
      </div>
    </div>
  );
};

const MessageAttachments: React.FC<{ message: ChatMessage }> = ({ message }) => (
  <>
    {message.attachments && message.attachments.length > 0 && (
      <div className="tnexus-chips tnexus-msg-chips">
        {message.attachments.map((att) => (
          <button
            key={att.id}
            type="button"
            className="tnexus-chip"
            onClick={() =>
              postToHost('editor/openFile', {
                filePath: att.filePath.replace(/\/$/, ''),
                startLine: att.startLine,
              })
            }
          >
            {att.kind === 'snippet' && att.startLine && att.endLine
              ? `${att.filePath} L${att.startLine}-${att.endLine}`
              : att.kind === 'image'
                ? att.filePath
                : `@${att.filePath}`}
          </button>
        ))}
      </div>
    )}
    {message.images && message.images.length > 0 && (
      <div className="tnexus-msg-images">
        {message.images.map((src, idx) => (
          <img key={idx} className="tnexus-msg-img" src={src} alt={`attachment-${idx + 1}`} />
        ))}
      </div>
    )}
  </>
);

const MessageItemInner: React.FC<MessageItemProps> = (p) => {
  const t = useT();
  const [editing, setEditing] = useState(false);
  const { message } = p;
  const timeline = Boolean(message.blocks && message.blocks.length > 0);
  const canContinue = Boolean(
    p.onContinue &&
    !p.busy &&
    (message.content.trim() || (message.tools ?? []).some((tool) => tool.output !== undefined))
  );
  const findClass = p.findActive
    ? ' tnexus-msg-find-active'
    : p.findMatch
      ? ' tnexus-msg-find-hit'
      : '';
  return (
    <div className={`tnexus-msg tnexus-msg-${message.role}${findClass}`} data-msg-id={message.id}>
      <MessageAttachments message={message} />
      {message.role === 'assistant' && (
        <MessageBlocks
          message={message}
          debugMode={p.debugMode}
          onApprove={p.onApprove}
          onAnswer={p.onAnswer}
          onBuildPlan={p.onBuildPlan}
        />
      )}
      {message.stepLimit && (
        <div className="tnexus-msg-error">
          {t('stepLimit').replace('{n}', String(message.stepLimit))}
        </div>
      )}
      <div className="tnexus-msg-body">
        {editing ? (
          <InlineEditor
            initialValue={message.content}
            onSave={(val) => {
              setEditing(false);
              p.onEdit(message.id, val);
            }}
            onCancel={() => setEditing(false)}
          />
        ) : message.role === 'assistant' ? (
          <AssistantText message={message} hideIfTimeline={timeline} debugMode={p.debugMode} />
        ) : (
          message.content
        )}
      </div>
      <MessageSources sources={message.sources} />
      {message.error && (
        <div className="tnexus-msg-error">
          Error: {message.error}
          {canContinue && (
            <button
              type="button"
              className="tnexus-ghost-btn"
              onClick={() => p.onContinue?.(message.id)}
            >
              {t('continueRun')}
            </button>
          )}
          <button type="button" className="tnexus-ghost-btn" onClick={() => p.onRetry(message.id)}>
            {t('retryTitle')}
          </button>
          <button
            type="button"
            className="tnexus-ghost-btn"
            onClick={() =>
              window.dispatchEvent(
                new CustomEvent('tnexus-open-feedback', {
                  detail: { messageId: message.id, error: message.error },
                })
              )
            }
          >
            导出诊断并反馈
          </button>
        </div>
      )}
      {message.role === 'assistant' && (
        <TaskStatus
          message={message}
          onStop={p.onStop}
          onStopAndRetry={
            p.onStop
              ? () => {
                  p.onStop?.();
                  window.setTimeout(() => p.onRetry(message.id), 60);
                }
              : undefined
          }
        />
      )}
      <MessageHeader
        message={message}
        busy={p.busy}
        editing={editing}
        onStartEdit={() => setEditing(true)}
        onRecall={p.onRecall ? () => p.onRecall?.(message.id) : undefined}
        onRetry={() => p.onRetry(message.id)}
        onFork={() => p.onFork(message.id)}
      />
    </div>
  );
};

export const MessageItem = React.memo(MessageItemInner);

export const MessageList: React.FC<{
  messages: ChatMessage[];
  busy: boolean;
  contentRef: React.RefObject<HTMLDivElement>;
  debugMode: boolean;
  findMatches?: Set<string>;
  activeFindId?: string | null;
  onApprove: (id: string, approved: boolean, reason?: string, managedRetry?: boolean) => void;
  onAnswer: (id: string, answer: string) => void;
  onBuildPlan: (markdown: string) => void;
  onEdit: (id: string, next: string) => void;
  onRecall: (id: string) => void;
  onRetry: (id: string) => void;
  onContinue?: (id: string) => void;
  onStop?: () => void;
  onFork: (id: string) => void;
}> = (p) => (
  <main className="tnexus-messages" ref={p.contentRef}>
    {p.messages.map((m) => (
      <MessageItem
        key={m.id}
        message={m}
        busy={p.busy}
        debugMode={p.debugMode}
        findMatch={Boolean(p.findMatches?.has(m.id))}
        findActive={p.activeFindId === m.id}
        onApprove={p.onApprove}
        onAnswer={p.onAnswer}
        onBuildPlan={p.onBuildPlan}
        onEdit={p.onEdit}
        onRecall={p.onRecall}
        onRetry={p.onRetry}
        onContinue={p.onContinue}
        onStop={p.onStop}
        onFork={p.onFork}
      />
    ))}
  </main>
);
