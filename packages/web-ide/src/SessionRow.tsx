import React, { useRef, useState } from 'react';
import { EditIcon, PinIcon, TrashIcon } from './Icons';
import type { UnifiedSession } from './sidebarGroups';

interface SessionRowProps {
  item: UnifiedSession;
  active: boolean;
  scopeTag?: string;
  onSelect: () => void;
  onPin: () => void;
  onRename: (nextTitle: string) => void;
  onDelete: () => void;
}

export const SessionRow: React.FC<SessionRowProps> = ({
  item,
  active,
  scopeTag,
  onSelect,
  onPin,
  onRename,
  onDelete,
}) => {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const closedRef = useRef(false);

  const startEdit = () => {
    closedRef.current = false;
    setDraft(item.title === 'New Chat' ? '' : item.title);
    setEditing(true);
  };

  const commit = () => {
    if (closedRef.current) {
      return;
    }
    closedRef.current = true;
    const trimmed = draft.trim();
    setEditing(false);
    if (trimmed && trimmed !== item.title) {
      onRename(trimmed);
    }
  };

  const cancel = () => {
    closedRef.current = true;
    setEditing(false);
  };

  if (editing) {
    return (
      <div className={`tn-session-row${active ? ' active' : ''}`}>
        <input
          className="tn-session-rename-input"
          autoFocus
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || e.keyCode === 229) {
              return;
            }
            if (e.key === 'Enter') {
              e.preventDefault();
              commit();
            } else if (e.key === 'Escape') {
              cancel();
            }
          }}
        />
      </div>
    );
  }

  const displayTitle = item.title === 'New Chat' ? '新对话' : item.title;

  return (
    <div className={`tn-session-row${active ? ' active' : ''}`}>
      <button
        type="button"
        className="tn-session-btn"
        onClick={onSelect}
        onDoubleClick={startEdit}
        title={scopeTag ? `${displayTitle} · ${scopeTag}` : displayTitle}
      >
        {item.pendingApproval && <span className="tn-dot-approval" aria-label="待审核" />}
        {!item.pendingApproval && item.busy && (
          <span className="tn-dot-running" aria-label="运行中" />
        )}
        {!item.pendingApproval && !item.busy && item.unread && (
          <span className="tn-dot-unread" aria-label="未读" />
        )}
        {item.pinned && <PinIcon size={11} className="tn-pin-mark" />}
        <span className="tn-truncate">{displayTitle}</span>
        {scopeTag && <span className="tn-session-scope">{scopeTag}</span>}
        {item.pendingApproval && <span className="tn-approval-tag">待审核</span>}
      </button>

      <div className="tn-session-actions">
        <button
          type="button"
          className={`tn-icon-ghost tn-row-act${item.pinned ? ' pinned' : ''}`}
          title={item.pinned ? '取消置顶' : '置顶'}
          onClick={(e) => {
            e.stopPropagation();
            onPin();
          }}
        >
          <PinIcon size={12} />
        </button>
        <button
          type="button"
          className="tn-icon-ghost tn-row-act"
          title="重命名"
          onClick={(e) => {
            e.stopPropagation();
            startEdit();
          }}
        >
          <EditIcon size={12} />
        </button>
        <button
          type="button"
          className="tn-icon-ghost tn-row-act danger"
          title="删除"
          onClick={(e) => {
            e.stopPropagation();
            onDelete();
          }}
        >
          <TrashIcon size={12} />
        </button>
      </div>
    </div>
  );
};
