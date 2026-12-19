import React from 'react';
import { ChatMessage } from '../types';

interface MessageItemProps {
  message: ChatMessage;
  onRollback: (checkpointId: string) => void;
}

export const MessageItem: React.FC<MessageItemProps> = ({ message, onRollback }) => (
  <div className={`tnexus-msg tnexus-msg-${message.role}`}>
    <div className="tnexus-msg-role">{message.role === 'user' ? 'You' : 'T-Nexus IDE'}</div>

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

    {message.checkpoints && message.checkpoints.length > 0 && (
      <div className="tnexus-checkpoints">
        {message.checkpoints.map((cp) => (
          <div key={cp.checkpointId} className="tnexus-cp-row">
            <span>{cp.summary}</span>
            <button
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

    <div className="tnexus-msg-body">{message.content || (message.streaming ? '...' : '')}</div>
    {message.error && <div className="tnexus-msg-error">Error: {message.error}</div>}
  </div>
);
