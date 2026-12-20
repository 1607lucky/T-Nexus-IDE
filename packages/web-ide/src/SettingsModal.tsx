import React, { useEffect, useState } from 'react';
import {
  ConnectionTestResult,
  getMcpServers,
  getRules,
  getSettings,
  McpServerItem,
  RuleItem,
  saveSettings,
  testSettingsConnection,
  toggleMcpServer,
  toggleRule,
  WebSettings,
} from './api';
import { CloseIcon } from './Icons';
import { ExtensionsTab } from './ExtensionsTab';
import { PermissionsTab } from './PermissionsTab';
import { GeneralTab, ModelsTab } from './SettingsTabs';
import { UpdateTab } from './UpdateTab';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  onSaved?: (settings: WebSettings) => void;
  onNotify?: (message: string, kind?: 'info' | 'success' | 'error') => void;
}

type SettingsTabId = 'models' | 'permissions' | 'general' | 'extensions' | 'about';

const EMPTY_SETTINGS: WebSettings = {
  language: 'zh-CN',
  theme: 'dark',
  model: 'mock',
  models: ['gpt-4o', 'deepseek-chat', 'deepseek-reasoner', 'mock'],
  base_url: '',
  api_key: '',
  proxy_url: '',
  fallback_model: '',
  external_editor: 'cursor',
  permission_mode: 'ask',
  allow_network: true,
  auto_check_updates: true,
  update_repo: '1607lucky/T-Nexus-IDE',
  allow_commands: [],
  deny_commands: [],
};

export const SettingsModal: React.FC<SettingsModalProps> = ({
  open,
  onClose,
  onSaved,
  onNotify,
}) => {
  const [tab, setTab] = useState<SettingsTabId>('models');
  const [form, setForm] = useState<WebSettings>(EMPTY_SETTINGS);
  const [modelsText, setModelsText] = useState('');
  const [rules, setRules] = useState<RuleItem[]>([]);
  const [servers, setServers] = useState<McpServerItem[]>([]);
  const [showKey, setShowKey] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<ConnectionTestResult | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) {
      return;
    }
    setError('');
    setTestResult(null);
    setShowKey(false);
    void Promise.all([getSettings(), getRules(), getMcpServers()])
      .then(([data, ruleRes, mcpRes]) => {
        setForm(data);
        setModelsText(data.models.join(', '));
        setRules(ruleRes.rules);
        setServers(mcpRes.servers);
      })
      .catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  }, [open]);

  useEffect(() => {
    if (!open) {
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) {
    return null;
  }

  const patch = (next: Partial<WebSettings>) => setForm((prev) => ({ ...prev, ...next }));

  const handleSave = async () => {
    setSaving(true);
    setError('');
    try {
      const models = modelsText
        .split(/[\n,]/)
        .map((s) => s.trim())
        .filter(Boolean);
      const saved = await saveSettings({ ...form, models });
      setForm(saved);
      setModelsText(saved.models.join(', '));
      onSaved?.(saved);
      onNotify?.('设置已保存并立即生效', 'success');
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const res = await testSettingsConnection({
        base_url: form.base_url,
        api_key: form.api_key,
        model: form.model,
        proxy_url: form.proxy_url,
      });
      setTestResult(res);
    } catch (err: unknown) {
      setTestResult({
        ok: false,
        latencyMs: 0,
        message: err instanceof Error ? err.message : String(err),
      });
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="tn-modal-backdrop" role="dialog" aria-label="设置中心" onClick={onClose}>
      <div className="tn-modal tn-settings-center" onClick={(e) => e.stopPropagation()}>
        <div className="tn-modal-head">
          <div>
            <h2>设置中心</h2>
            <p className="tn-modal-sub">配置模型接口、外观、本地外部编辑器与 Rules / MCP</p>
          </div>
          <button type="button" className="tn-icon-ghost" aria-label="关闭" onClick={onClose}>
            <CloseIcon size={16} />
          </button>
        </div>

        <div className="tn-settings-body">
          <nav className="tn-settings-nav" aria-label="设置分类">
            <button
              type="button"
              className={tab === 'models' ? 'active' : ''}
              onClick={() => setTab('models')}
            >
              模型与接口
            </button>
            <button
              type="button"
              className={tab === 'permissions' ? 'active' : ''}
              onClick={() => setTab('permissions')}
            >
              权限与安全
            </button>
            <button
              type="button"
              className={tab === 'general' ? 'active' : ''}
              onClick={() => setTab('general')}
            >
              通用与外观
            </button>
            <button
              type="button"
              className={tab === 'extensions' ? 'active' : ''}
              onClick={() => setTab('extensions')}
            >
              规则与 MCP
            </button>
            <button
              type="button"
              className={tab === 'about' ? 'active' : ''}
              onClick={() => setTab('about')}
            >
              关于与更新
            </button>
          </nav>

          <div className="tn-settings-content">
            {error && <div className="tn-alert-error">{error}</div>}
            {tab === 'models' && (
              <ModelsTab
                form={form}
                modelsText={modelsText}
                showKey={showKey}
                testing={testing}
                testResult={testResult}
                onPatch={patch}
                onModelsTextChange={setModelsText}
                onToggleKey={() => setShowKey((prev) => !prev)}
                onTest={() => void handleTest()}
              />
            )}
            {tab === 'permissions' && <PermissionsTab form={form} onPatch={patch} />}
            {tab === 'general' && <GeneralTab form={form} onPatch={patch} />}
            {tab === 'extensions' && (
              <ExtensionsTab
                rules={rules}
                servers={servers}
                onToggleRule={(name, enabled) => {
                  void toggleRule(name, enabled).then((r) => setRules(r.rules));
                }}
                onToggleMcp={(name, enabled) => {
                  void toggleMcpServer(name, enabled).then((r) => setServers(r.servers));
                }}
                onRulesChanged={setRules}
                onServersChanged={setServers}
                onError={setError}
              />
            )}
            {tab === 'about' && <UpdateTab onNotify={onNotify} />}
          </div>
        </div>

        <div className="tn-modal-actions tn-settings-foot">
          <button type="button" className="tn-btn-subtle" onClick={onClose} disabled={saving}>
            关闭
          </button>
          <button
            type="button"
            className="tn-btn-primary"
            onClick={() => void handleSave()}
            disabled={saving}
          >
            {saving ? '保存中...' : '保存设置'}
          </button>
        </div>
      </div>
    </div>
  );
};
