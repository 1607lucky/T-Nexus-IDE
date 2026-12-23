import React from 'react';
import type { McpServerItem, RuleItem, SkillItem } from './api';
import { McpSection } from './McpSection';
import { RulesSection } from './RulesSection';
import { SkillsSection } from './SkillsSection';

interface ExtensionsTabProps {
  rules: RuleItem[];
  servers: McpServerItem[];
  skills: SkillItem[];
  onToggleRule: (name: string, enabled: boolean) => void;
  onToggleMcp: (name: string, enabled: boolean) => void;
  onToggleSkill: (name: string, enabled: boolean) => void;
  onToggleSkillsBatch: (names: string[], enabled: boolean) => void;
  onRulesChanged: (rules: RuleItem[]) => void;
  onServersChanged: (servers: McpServerItem[]) => void;
  onError: (msg: string) => void;
}

export const ExtensionsTab: React.FC<ExtensionsTabProps> = (p) => (
  <div className="tn-settings-pane tn-ext-pane">
    <SkillsSection
      skills={p.skills}
      onToggle={p.onToggleSkill}
      onToggleBatch={p.onToggleSkillsBatch}
    />
    <RulesSection
      rules={p.rules}
      onToggle={p.onToggleRule}
      onChanged={p.onRulesChanged}
      onError={p.onError}
    />
    <McpSection
      servers={p.servers}
      onToggle={p.onToggleMcp}
      onChanged={p.onServersChanged}
      onError={p.onError}
    />
  </div>
);
