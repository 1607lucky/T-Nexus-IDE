import React, { useState } from 'react';
import type { RuleItem } from './api';
import { PlusIcon } from './Icons';
import { RuleCard } from './RuleCard';
import { RuleEditor } from './RuleEditor';
import { NEW_RULE_TEMPLATE, RuleDraft, useRuleActions } from './useRuleActions';

interface RulesSectionProps {
  rules: RuleItem[];
  onToggle: (name: string, enabled: boolean) => void;
  onChanged: (rules: RuleItem[]) => void;
  onError: (msg: string) => void;
}

export const RulesSection: React.FC<RulesSectionProps> = (p) => {
  const [editing, setEditing] = useState<RuleDraft | null>(null);
  const { saving, load, save, remove } = useRuleActions(p.onChanged, p.onError, () =>
    setEditing(null)
  );

  const openEditor = async (name: string) => {
    const draft = await load(name);
    if (draft) {
      setEditing(draft);
    }
  };

  return (
    <section className="tn-ext-section">
      <header className="tn-ext-section-head">
        <div className="tn-ext-section-title">
          <h3>全局规则</h3>
          <p>适用于所有会话的 Markdown 规则，保存在 ~/.t-nexus/rules</p>
        </div>
        <button
          type="button"
          className="tn-btn-subtle"
          onClick={() => setEditing({ name: '', content: NEW_RULE_TEMPLATE, isNew: true })}
        >
          <PlusIcon size={13} />
          <span>新建规则</span>
        </button>
      </header>

      {editing && (
        <RuleEditor
          draft={editing}
          saving={saving}
          onChange={setEditing}
          onCancel={() => setEditing(null)}
          onSave={() => void save(editing)}
        />
      )}

      {p.rules.length === 0 ? (
        <div className="tn-ext-empty">暂无全局规则。新建后 Agent 会在所有会话中遵循。</div>
      ) : (
        <div className="tn-ext-cards">
          {p.rules.map((rule) => (
            <RuleCard
              key={rule.name}
              rule={rule}
              onEdit={() => void openEditor(rule.name)}
              onDelete={() => void remove(rule.name)}
              onToggle={(enabled) => p.onToggle(rule.name, enabled)}
            />
          ))}
        </div>
      )}
    </section>
  );
};
