import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { MarkdownBody } from '@chat/components/MarkdownBody';
import { CloseIcon } from './Icons';
import type { RuleDraft } from './useRuleActions';

type ViewMode = 'edit' | 'split' | 'preview';

function stripFrontmatter(raw: string): string {
  return raw.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n*/, '');
}

const VIEW_MODES: { value: ViewMode; label: string }[] = [
  { value: 'edit', label: '编辑' },
  { value: 'split', label: '分栏' },
  { value: 'preview', label: '预览' },
];

export const RuleEditor: React.FC<{
  draft: RuleDraft;
  saving: boolean;
  onChange: (next: RuleDraft) => void;
  onCancel: () => void;
  onSave: () => void;
}> = ({ draft, saving, onChange, onCancel, onSave }) => {
  const [viewMode, setViewMode] = useState<ViewMode>('split');
  const initialContentRef = useRef(draft.content);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const dirty = draft.content !== initialContentRef.current;

  useEffect(() => {
    if (draft.isNew) {
      nameRef.current?.focus();
    } else {
      textareaRef.current?.focus();
    }
  }, [draft.isNew]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopImmediatePropagation();
        onCancel();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (!saving && draft.name.trim()) {
          onSave();
        }
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [draft.name, onCancel, onSave, saving]);

  const handleTextareaKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) {
      return;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      const el = e.currentTarget;
      const start = el.selectionStart;
      const end = el.selectionEnd;
      const next = `${draft.content.slice(0, start)}  ${draft.content.slice(end)}`;
      onChange({ ...draft, content: next });
      window.requestAnimationFrame(() => {
        el.selectionStart = start + 2;
        el.selectionEnd = start + 2;
      });
    }
  };

  const lineCount = draft.content ? draft.content.split('\n').length : 0;
  const charCount = draft.content.length;
  const previewBody = stripFrontmatter(draft.content).trim();

  return createPortal(
    <div
      className="tn-modal-backdrop tn-rule-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={draft.isNew ? '新建全局规则' : `编辑规则 ${draft.name}`}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !dirty) {
          onCancel();
        }
      }}
    >
      <div className="tn-modal tn-rule-modal">
        <header className="tn-rule-modal-head">
          <div className="tn-rule-modal-title">
            {draft.isNew ? (
              <input
                ref={nameRef}
                className="tn-input tn-rule-modal-name"
                value={draft.name}
                placeholder="输入规则文件名，如 coding-style.md"
                onChange={(e) => onChange({ ...draft, name: e.target.value })}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || e.keyCode === 229) {
                    return;
                  }
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    textareaRef.current?.focus();
                  }
                }}
              />
            ) : (
              <div className="tn-rule-modal-file">
                <span className="tn-rule-modal-filename">{draft.name}</span>
                <span className="tn-rule-modal-badge">Markdown</span>
              </div>
            )}
          </div>
          <div className="tn-rule-modal-controls">
            <div className="tn-segment-bar" role="radiogroup" aria-label="视图模式">
              {VIEW_MODES.map((m) => (
                <button
                  key={m.value}
                  type="button"
                  role="radio"
                  aria-checked={viewMode === m.value}
                  className={`tn-segment-item${viewMode === m.value ? ' active' : ''}`}
                  onClick={() => setViewMode(m.value)}
                >
                  {m.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="tn-icon-ghost"
              aria-label="关闭编辑器"
              onClick={onCancel}
            >
              <CloseIcon size={15} />
            </button>
          </div>
        </header>

        <div className={`tn-rule-modal-body mode-${viewMode}`}>
          {viewMode !== 'preview' && (
            <textarea
              ref={textareaRef}
              className="tn-rule-modal-textarea"
              value={draft.content}
              spellCheck={false}
              placeholder="输入 Markdown 规则内容…"
              onChange={(e) => onChange({ ...draft, content: e.target.value })}
              onKeyDown={handleTextareaKeyDown}
            />
          )}
          {viewMode !== 'edit' && (
            <div className="tn-rule-modal-preview">
              {previewBody ? (
                <MarkdownBody content={previewBody} />
              ) : (
                <div className="tn-rule-modal-preview-empty">暂无可预览的 Markdown 内容</div>
              )}
            </div>
          )}
        </div>

        <footer className="tn-rule-modal-foot">
          <span className="tn-ext-hint">
            {lineCount} 行 · {charCount} 字
            {draft.isNew ? ' · 保存时自动补全 .md 后缀' : ' · ⌘S 保存'}
          </span>
          <div className="tn-ext-actions">
            <button type="button" className="tn-btn-subtle" onClick={onCancel}>
              取消
            </button>
            <button
              type="button"
              className="tn-btn-primary"
              disabled={saving || !draft.name.trim()}
              onClick={onSave}
            >
              {saving ? '保存中…' : '保存规则'}
            </button>
          </div>
        </footer>
      </div>
    </div>,
    document.body
  );
};
