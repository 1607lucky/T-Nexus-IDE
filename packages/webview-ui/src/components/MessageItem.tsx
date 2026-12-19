import React from 'react';
import { ChatMessage, PendingApproval } from '../types';
import { MarkdownBody } from './MarkdownBody';

interface MessageItemProps {
  message: ChatMessage;
  onRollback: (checkpointId: string) => void;
  onApprove: (approvalId: string, approved: boolean) => void;
}

const ApprovalCards: React.FC<{
  approvals: PendingApproval[];
  onApprove: (approvalId: string, approved: boolean) => void;
}> = ({ approvals, onApprove }) => (
  <div className="tnexus-approvals">
    {approvals.map((apr) => (
      <div
        key={apr.approvalId}
        className={`tnexus-approval-card${apr.dangerous ? ' dangerous' : ''}`}
      >
        <div className="tnexus-approval-head">
          <span>{apr.dangerous ? 'High-risk command' : 'Run shell command?'}</span>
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
              Run
            </button>
            <button
              type="button"
              className="tnexus-code-btn"
              onClick={() => onApprove(apr.approvalId, false)}
            >
              Reject
            </button>
          </div>
        )}
      </div>
    ))}
  </div>
);

export const MessageItem: React.FC<MessageItemProps> = ({ message, onRollback, onApprove }) => (
  <div className={`tnexus-msg tnexus-msg-${message.role}`}>
    <div className="tnexus-msg-role">{message.role === 'user' ? 'You' : 'T-Nexus IDE'}</div>

    {message.attachments && message.attachments.length > 0 && (
      <div className="tnexus-chips tnexus-msg-chips">
        {message.attachments.map((att) => (
          <span key={att.id} className="tnexus-chip">
            {att.kind === 'snippet' && att.startLine && att.endLine
              ? `${att.filePath} L${att.startLine}-${att.endLine}`
              : `@${att.filePath}`}
          </span>
        ))}
      </div>
    )}

    {message.reasoning && (
      <details className="tnexus-thinking">
        <summary>Thinking</summary>
        <div className="tnexus-thinking-body">{message.reasoning}</div>
      </details>
    )}

    {message.tools && message.tools.length > 0 && (
      <div className="tnexus-tools">
        {message.tools.map((t, idx) => (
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
    )}

    {message.approvals && message.approvals.length > 0 && (
      <ApprovalCards approvals={message.approvals} onApprove={onApprove} />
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
              onClick={() => onRollback(cp.checkpointId)}
            >
              {cp.restored ? 'Rolled back' : 'Rollback'}
            </button>
          </div>
        ))}
      </div>
    )}

    <div className="tnexus-msg-body">
      {message.role === 'assistant' ? (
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
    {message.error && <div className="tnexus-msg-error">Error: {message.error}</div>}
  </div>
);
