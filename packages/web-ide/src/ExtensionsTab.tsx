import React from 'react';
import type { McpServerItem, RuleItem } from './api';
import { McpSection } from './McpSection';
import { RulesSection } from './RulesSection';

interface ExtensionsTabProps {
  rules: RuleItem[];
  servers: McpServerItem[];
  onToggleRule: (name: string, enabled: boolean) => void;
  onToggleMcp: (name: string, enabled: boolean) => void;
  onRulesChanged: (rules: RuleItem[]) => void;
  onServersChanged: (servers: McpServerItem[]) => void;
  onError: (msg: string) => void;
}

export const ExtensionsTab: React.FC<ExtensionsTabProps> = (p) => (
  <div className="tn-settings-pane tn-ext-pane">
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
