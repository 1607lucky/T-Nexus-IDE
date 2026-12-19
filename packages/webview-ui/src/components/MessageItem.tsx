import React, { useState } from 'react';
import { useT } from '../i18n';
import { ChatMessage, PendingApproval } from '../types';
import { EditIcon, ForkIcon, RetryIcon } from './Icons';
import { MarkdownBody } from './MarkdownBody';

interface MessageItemProps {
  message: ChatMessage;
  busy: boolean;
  onRollback: (checkpointId: string) => void;
  onApprove: (approvalId: string, approved: boolean) => void;
  onEdit: (messageId: string, nextContent: string) => void;
  onRetry: (messageId: string) => void;
  onFork: (messageId: string) => void;
}

const ApprovalCards: React.FC<{
  approvals: PendingApproval[];
  onApprove: (approvalId: string, approved: boolean) => void;
}> = ({ approvals, onApprove }) => {
  const t = useT();
  return (
    <div className="tnexus-approvals">
      {approvals.map((apr) => (
        <div
          key={apr.approvalId}
          className={`tnexus-approval-card${apr.dangerous ? ' dangerous' : ''}`}
        >
          <div className="tnexus-approval-head">
            <span>{apr.dangerous ? t('highRiskCmd') : t('runShellCmd')}</span>
            {apr.decision && <span className="tnexus-tool-state">{apr.decision}</span>}
          </div>
          <pre className="tnexus-tool-pre">{apr.command}</pre>
          {!apr.decision && (
            <div className="tnexus-approval-actions">
              <button
                type="button"
                className="tnexus-code-btn tnexus-code-apply"
                onClick={() => onApprove(apr.approvalId, true)}
              >
                {t('run')}
              </button>
              <button
                type="button"
                className="tnexus-code-btn"
                onClick={() => onApprove(apr.approvalId, false)}
              >
                {t('reject')}
              </button>
            </div>
          )}
        </div>
      ))}
    </div>
  );
};

const InlineEditor: React.FC<{
  initialValue: string;
  onSave: (val: string) => void;
  onCancel: () => void;
}> = ({ initialValue, onSave, onCancel }) => {
  const [draft, setDraft] = useState(initialValue);
  return (
    <div className="tnexus-edit-box">
      <textarea
        className="tnexus-input"
        rows={3}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
      />
      <div className="tnexus-edit-actions">
        <button
          type="button"
          className="tnexus-code-btn tnexus-code-apply"
          disabled={!draft.trim()}
          onClick={() => onSave(draft)}
        >
          Save &amp; Send
        </button>
        <button type="button" className="tnexus-code-btn" onClick={onCancel}>
          Cancel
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
  onRetry: () => void;
  onFork: () => void;
}> = ({ message, busy, editing, onStartEdit, onRetry, onFork }) => {
  const t = useT();
  return (
    <div className="tnexus-msg-head">
      <div className="tnexus-msg-role">{message.role === 'user' ? t('you') : 'T-Nexus IDE'}</div>
      {!busy && !editing && (
        <div className="tnexus-msg-actions">
          {message.role === 'user' && (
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
          <button
            type="button"
            className="tnexus-icon-btn tnexus-icon-sm"
            onClick={onFork}
            title={t('forkTitle')}
            aria-label={t('forkTitle')}
          >
            <ForkIcon size={12} />
          </button>
        </div>
      )}
    </div>
  );
};

const ToolCards: React.FC<{ tools: NonNullable<ChatMessage['tools']> }> = ({ tools }) => (
  <div className="tnexus-tools">
    {tools.map((t, idx) => (
      <details key={idx} className="tnexus-tool-card">
        <summary>
          <span>{t.toolName}</span>
          <span className="tnexus-tool-state">
            {t.output === undefined ? 'running...' : t.success ? 'ok' : 'failed'}
          </span>
        </summary>
        {t.arguments && <pre className="tnexus-tool-pre">{t.arguments}</pre>}
        {t.output && <pre className="tnexus-tool-pre">{t.output}</pre>}
      </details>
    ))}
  </div>
);

const MessageAttachments: React.FC<{ message: ChatMessage }> = ({ message }) => (
  <>
    {message.attachments && message.attachments.length > 0 && (
      <div className="tnexus-chips tnexus-msg-chips">
        {message.attachments.map((att) => (
          <span key={att.id} className="tnexus-chip">
            {att.kind === 'snippet' && att.startLine && att.endLine
              ? `${att.filePath} L${att.startLine}-${att.endLine}`
              : att.kind === 'image'
                ? att.filePath
                : `@${att.filePath}`}
          </span>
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

const MessageBody: React.FC<{
  message: ChatMessage;
  editing: boolean;
  onSave: (val: string) => void;
  onCancel: () => void;
}> = ({ message, editing, onSave, onCancel }) => (
  <div className="tnexus-msg-body">
    {editing ? (
      <InlineEditor initialValue={message.content} onSave={onSave} onCancel={onCancel} />
    ) : message.role === 'assistant' ? (
      message.content ? (
        <MarkdownBody content={message.content} />
      ) : message.streaming ? (
        '...'
      ) : (
        ''
      )
    ) : (
      message.content
    )}
  </div>
);

export const MessageItem: React.FC<MessageItemProps> = (p) => {
  const [editing, setEditing] = useState(false);
  const { message } = p;
  return (
    <div className={`tnexus-msg tnexus-msg-${message.role}`}>
      <MessageHeader
        message={message}
        busy={p.busy}
        editing={editing}
        onStartEdit={() => setEditing(true)}
        onRetry={() => p.onRetry(message.id)}
        onFork={() => p.onFork(message.id)}
      />
      <MessageAttachments message={message} />
      {message.reasoning && (
        <details className="tnexus-thinking">
          <summary>Thinking</summary>
          <div className="tnexus-thinking-body">{message.reasoning}</div>
        </details>
      )}
      {message.tools && message.tools.length > 0 && <ToolCards tools={message.tools} />}
      {message.approvals && message.approvals.length > 0 && (
        <ApprovalCards approvals={message.approvals} onApprove={p.onApprove} />
      )}
      {message.checkpoints && message.checkpoints.length > 0 && (
        <div className="tnexus-checkpoints">
          {message.checkpoints.map((cp) => (
            <div key={cp.checkpointId} className="tnexus-cp-row">
              <span>{cp.summary}</span>
              <button
                type="button"
                className="tnexus-ghost-btn"
                disabled={cp.restored}
                onClick={() => p.onRollback(cp.checkpointId)}
              >
                {cp.restored ? 'Rolled back' : 'Rollback'}
              </button>
            </div>
          ))}
        </div>
      )}
      <MessageBody
        message={message}
        editing={editing}
        onSave={(val) => {
          setEditing(false);
          p.onEdit(message.id, val);
        }}
        onCancel={() => setEditing(false)}
      />
      {message.error && <div className="tnexus-msg-error">Error: {message.error}</div>}
    </div>
  );
};
