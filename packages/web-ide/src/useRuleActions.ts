import { useState } from 'react';
import type { RuleItem } from './api';
import { deleteRule, getRuleContent, saveRule } from './apiExtra';

export interface RuleDraft {
  name: string;
  content: string;
  isNew: boolean;
}

export const NEW_RULE_TEMPLATE = '---\nenabled: true\n---\n\n';

export function useRuleActions(
  onChanged: (rules: RuleItem[]) => void,
  onError: (msg: string) => void,
  closeEditor: () => void
) {
  const [saving, setSaving] = useState(false);

  const load = async (name: string): Promise<RuleDraft | null> => {
    try {
      const res = await getRuleContent(name);
      return { name: res.name, content: res.content, isNew: false };
    } catch (err: unknown) {
      onError(err instanceof Error ? err.message : String(err));
      return null;
    }
  };

  const save = async (draft: RuleDraft) => {
    if (!draft.name.trim()) {
      return;
    }
    setSaving(true);
    try {
      const res = await saveRule(draft.name.trim(), draft.content);
      onChanged(res.rules);
      closeEditor();
    } catch (err: unknown) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const remove = async (name: string) => {
    if (!window.confirm(`删除规则「${name}」？`)) {
      return;
    }
    try {
      const res = await deleteRule(name);
      onChanged(res.rules);
      closeEditor();
    } catch (err: unknown) {
      onError(err instanceof Error ? err.message : String(err));
    }
  };

  return { saving, load, save, remove };
}
