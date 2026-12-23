import React, { useState } from 'react';
import type { McpServerItem, RuleItem, SkillItem, WebSettings } from './api';
import { ExtensionsTab } from './ExtensionsTab';
import { PermissionsTab } from './PermissionsTab';
import { GeneralTab, ModelsTab } from './SettingsTabs';
import { UpdateTab } from './UpdateTab';
import { useConnectionTest } from './useSettingsData';

export type SettingsTabId = 'models' | 'permissions' | 'general' | 'extensions' | 'about';

export interface SettingsTabData {
  form: WebSettings;
  modelsText: string;
  rules: RuleItem[];
  servers: McpServerItem[];
  skills: SkillItem[];
  setError: (msg: string) => void;
  setModelsText: (v: string) => void;
  setRules: (v: RuleItem[]) => void;
  setServers: (v: McpServerItem[]) => void;
  patch: (patch: Partial<WebSettings>) => void;
  toggleRule: (name: string, enabled: boolean) => void;
  toggleMcp: (name: string, enabled: boolean) => void;
  toggleSkill: (name: string, enabled: boolean) => void;
  toggleSkillsBatch: (names: string[], enabled: boolean) => void;
  saveState: 'idle' | 'saving' | 'saved';
  onNotify?: (message: string, kind?: 'info' | 'success' | 'error') => void;
}

export const SettingsPane: React.FC<{ tab: SettingsTabId; data: SettingsTabData }> = ({
  tab,
  data,
}) => {
  const [showKey, setShowKey] = useState(false);
  const { testing, testResult, test } = useConnectionTest(data.form);

  if (tab === 'models') {
    return (
      <ModelsTab
        form={data.form}
        modelsText={data.modelsText}
        showKey={showKey}
        testing={testing}
        testResult={testResult}
        onPatch={data.patch}
        onModelsTextChange={data.setModelsText}
        onToggleKey={() => setShowKey((prev) => !prev)}
        onTest={() => void test()}
      />
    );
  }
  if (tab === 'permissions') {
    return <PermissionsTab form={data.form} onPatch={data.patch} />;
  }
  if (tab === 'general') {
    return <GeneralTab form={data.form} onPatch={data.patch} />;
  }
  if (tab === 'extensions') {
    return (
      <ExtensionsTab
        rules={data.rules}
        servers={data.servers}
        skills={data.skills}
        onToggleRule={data.toggleRule}
        onToggleMcp={data.toggleMcp}
        onToggleSkill={data.toggleSkill}
        onToggleSkillsBatch={data.toggleSkillsBatch}
        onRulesChanged={data.setRules}
        onServersChanged={data.setServers}
        onError={data.setError}
      />
    );
  }
  return <UpdateTab form={data.form} onPatch={data.patch} onNotify={data.onNotify} />;
};
