import React from 'react';
import { CloseIcon } from './Icons';
import type { RuleDraft } from './useRuleActions';

export const RuleEditor: React.FC<{
  draft: RuleDraft;
  saving: boolean;
  onChange: (next: RuleDraft) => void;
  onCancel: () => void;
  onSave: () => void;
}> = ({ draft, saving, onChange, onCancel, onSave }) => (
  <div className="tn-ext-editor">
    <div className="tn-ext-editor-head">
      <input
        className="tn-ext-editor-name"
        value={draft.name}
        disabled={!draft.isNew}
        placeholder="规则文件名，如 coding-style.md"
        onChange={(e) => onChange({ ...draft, name: e.target.value })}
      />
      <button type="button" className="tn-icon-ghost" aria-label="关闭编辑器" onClick={onCancel}>
        <CloseIcon size={14} />
      </button>
    </div>
    <textarea
      className="tn-ext-editor-body"
      value={draft.content}
      spellCheck={false}
      placeholder="输入规则 Markdown 内容..."
      onChange={(e) => onChange({ ...draft, content: e.target.value })}
    />
    <div className="tn-ext-editor-foot">
      <span className="tn-ext-hint">
        {draft.isNew ? '新规则将自动补全 .md 后缀' : '编辑后保存立即生效'}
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
          {saving ? '保存中...' : '保存规则'}
        </button>
      </div>
    </div>
  </div>
);
