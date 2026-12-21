import React from 'react';
import { ConnectionTestResult, ThemeMode, WebSettings } from './api';
import { SettingsRow } from './SettingsRow';
import { SettingsSection } from './SettingsSection';

const PRESETS = [
  { label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o' },
  { label: 'DeepSeek', baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat' },
  { label: 'Anthropic', baseUrl: 'https://api.anthropic.com', model: 'claude-3-7-sonnet-latest' },
  {
    label: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    model: 'anthropic/claude-3.7-sonnet',
  },
  { label: 'Mock', baseUrl: '', model: 'mock' },
];

const ProviderSection: React.FC<{
  form: WebSettings;
  showKey: boolean;
  onPatch: (patch: Partial<WebSettings>) => void;
  onToggleKey: () => void;
}> = ({ form, showKey, onPatch, onToggleKey }) => (
  <SettingsSection title="服务商">
    <SettingsRow title="快捷预设" description="选择后可自动填入接口地址与默认模型" stacked>
      <div className="tn-preset-row">
        {PRESETS.map((preset) => (
          <button
            key={preset.label}
            type="button"
            className={`tn-chip-btn${form.model === preset.model ? ' active' : ''}`}
            onClick={() => onPatch({ base_url: preset.baseUrl, model: preset.model })}
          >
            {preset.label}
          </button>
        ))}
      </div>
    </SettingsRow>
    <SettingsRow title="API Base URL" description="兼容 OpenAI 协议的接口地址" stacked>
      <input
        className="tn-input"
        value={form.base_url}
        placeholder="https://api.openai.com/v1"
        onChange={(e) => onPatch({ base_url: e.target.value })}
      />
    </SettingsRow>
    <SettingsRow title="API Key" description="仅保存在本地配置文件中" stacked>
      <div className="tn-input-row">
        <input
          className="tn-input"
          type={showKey ? 'text' : 'password'}
          value={form.api_key}
          placeholder="sk-..."
          onChange={(e) => onPatch({ api_key: e.target.value })}
        />
        <button type="button" className="tn-btn-subtle" onClick={onToggleKey}>
          {showKey ? '隐藏' : '显示'}
        </button>
      </div>
    </SettingsRow>
  </SettingsSection>
);

const ModelSection: React.FC<{
  form: WebSettings;
  modelsText: string;
  testing: boolean;
  testResult: ConnectionTestResult | null;
  onPatch: (patch: Partial<WebSettings>) => void;
  onModelsTextChange: (value: string) => void;
  onTest: () => void;
}> = ({ form, modelsText, testing, testResult, onPatch, onModelsTextChange, onTest }) => (
  <SettingsSection title="模型">
    <SettingsRow title="默认模型" description="会话默认使用的模型">
      <input
        className="tn-input tn-input-sm"
        value={form.model}
        placeholder="gpt-4o"
        onChange={(e) => onPatch({ model: e.target.value })}
      />
    </SettingsRow>
    <SettingsRow title="备用模型" description="主模型失败时自动切换">
      <input
        className="tn-input tn-input-sm"
        value={form.fallback_model}
        placeholder="可选"
        onChange={(e) => onPatch({ fallback_model: e.target.value })}
      />
    </SettingsRow>
    <SettingsRow title="可选模型列表" description="逗号或换行分隔" stacked>
      <textarea
        className="tn-input"
        rows={2}
        value={modelsText}
        placeholder="gpt-4o, deepseek-chat"
        onChange={(e) => onModelsTextChange(e.target.value)}
      />
    </SettingsRow>
    <SettingsRow title="连接测试" description="验证接口地址与密钥是否可用">
      <div className="tn-test-row">
        <button type="button" className="tn-btn-subtle" onClick={onTest} disabled={testing}>
          {testing ? '测试中…' : '测试连接'}
        </button>
        {testResult && (
          <span className={testResult.ok ? 'tn-status-ok' : 'tn-status-err'}>
            {testResult.message}
          </span>
        )}
      </div>
    </SettingsRow>
  </SettingsSection>
);

const ContextSection: React.FC<{
  form: WebSettings;
  onPatch: (patch: Partial<WebSettings>) => void;
}> = ({ form, onPatch }) => {
  const windowValue =
    form.context_window_tokens === undefined || form.context_window_tokens === null
      ? ''
      : String(form.context_window_tokens);
  const outputValue =
    form.max_output_tokens === undefined || form.max_output_tokens === null
      ? ''
      : String(form.max_output_tokens);
  const parsePositiveInt = (raw: string): number | null => {
    const parsed = Number.parseInt(raw, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  };
  return (
    <SettingsSection title="上下文">
      <SettingsRow
        title="上下文窗口大小"
        description="模型上下文 token 上限，影响用量报表与自动压缩时机"
        stacked
      >
        <input
          className="tn-input"
          type="number"
          min={1000}
          step={1000}
          value={windowValue}
          placeholder="默认 128000"
          onChange={(e) => {
            const raw = e.target.value;
            onPatch({ context_window_tokens: raw === '' ? null : parsePositiveInt(raw) });
          }}
        />
      </SettingsRow>
      <SettingsRow
        title="单轮最大输出"
        description="每次回复的 token 上限，留空使用服务商默认值"
        stacked
      >
        <input
          className="tn-input"
          type="number"
          min={256}
          step={256}
          value={outputValue}
          placeholder="默认 16384（Max 模式）"
          onChange={(e) => {
            const raw = e.target.value;
            onPatch({ max_output_tokens: raw === '' ? null : parsePositiveInt(raw) });
          }}
        />
      </SettingsRow>
    </SettingsSection>
  );
};

export const ModelsTab: React.FC<{
  form: WebSettings;
  modelsText: string;
  showKey: boolean;
  testing: boolean;
  testResult: ConnectionTestResult | null;
  onPatch: (patch: Partial<WebSettings>) => void;
  onModelsTextChange: (value: string) => void;
  onToggleKey: () => void;
  onTest: () => void;
}> = ({
  form,
  modelsText,
  showKey,
  testing,
  testResult,
  onPatch,
  onModelsTextChange,
  onToggleKey,
  onTest,
}) => (
  <div className="tn-settings-pane">
    <ProviderSection form={form} showKey={showKey} onPatch={onPatch} onToggleKey={onToggleKey} />
    <ModelSection
      form={form}
      modelsText={modelsText}
      testing={testing}
      testResult={testResult}
      onPatch={onPatch}
      onModelsTextChange={onModelsTextChange}
      onTest={onTest}
    />
    <ContextSection form={form} onPatch={onPatch} />
  </div>
);

const ACCENTS = [
  '#6f8f3f',
  '#e0245e',
  '#f97316',
  '#eab308',
  '#22c55e',
  '#14b8a6',
  '#06b6d4',
  '#3b82f6',
  '#6366f1',
  '#8b5cf6',
  '#a855f7',
  '#ec4899',
];

const AccentPicker: React.FC<{ value: string; onChange: (value: string) => void }> = ({
  value,
  onChange,
}) => (
  <div className="tn-accent-row">
    {ACCENTS.map((color) => (
      <button
        key={color}
        type="button"
        className={`tn-accent-dot${value.toLowerCase() === color ? ' active' : ''}`}
        style={{ background: color }}
        aria-label={`强调色 ${color}`}
        aria-pressed={value.toLowerCase() === color}
        onClick={() => onChange(color)}
      />
    ))}
    <label className="tn-accent-custom" title="自定义颜色">
      <input type="color" value={value} onChange={(e) => onChange(e.target.value)} />
      <span>自定义</span>
    </label>
  </div>
);

const AppearanceSection: React.FC<{
  form: WebSettings;
  onPatch: (patch: Partial<WebSettings>) => void;
}> = ({ form, onPatch }) => (
  <SettingsSection title="外观">
    <SettingsRow title="主题模式" description="跟随系统会自动匹配操作系统的深浅色">
      <select
        className="tn-input tn-input-sm"
        value={form.theme}
        onChange={(e) => onPatch({ theme: e.target.value as ThemeMode })}
      >
        <option value="system">跟随系统</option>
        <option value="dark">深色</option>
        <option value="light">浅色</option>
      </select>
    </SettingsRow>
    <SettingsRow title="强调色" description="用于按钮、选中态与链接的主色调" stacked>
      <AccentPicker value={form.accent} onChange={(accent) => onPatch({ accent })} />
    </SettingsRow>
    <SettingsRow title="界面语言" description="切换后立即生效">
      <select
        className="tn-input tn-input-sm"
        value={form.language}
        onChange={(e) => onPatch({ language: e.target.value as 'zh-CN' | 'en' })}
      >
        <option value="zh-CN">简体中文</option>
        <option value="en">English</option>
      </select>
    </SettingsRow>
    <SettingsRow title="外部编辑器" description="从会话打开文件时使用的本地编辑器">
      <select
        className="tn-input tn-input-sm"
        value={form.external_editor}
        onChange={(e) => onPatch({ external_editor: e.target.value })}
      >
        <option value="cursor">Cursor</option>
        <option value="code">VS Code</option>
        <option value="open">系统默认应用</option>
      </select>
    </SettingsRow>
  </SettingsSection>
);

const NetworkSection: React.FC<{
  form: WebSettings;
  onPatch: (patch: Partial<WebSettings>) => void;
}> = ({ form, onPatch }) => (
  <SettingsSection title="网络与通知">
    <SettingsRow title="代理地址" description="可选，用于访问受限网络" stacked>
      <input
        className="tn-input"
        value={form.proxy_url}
        placeholder="http://127.0.0.1:7890"
        onChange={(e) => onPatch({ proxy_url: e.target.value })}
      />
    </SettingsRow>
    <SettingsRow title="桌面通知" description="后台会话完成或需要审核时提醒">
      <button
        type="button"
        className="tn-btn-subtle"
        onClick={() => {
          if (typeof Notification !== 'undefined') {
            void Notification.requestPermission();
          }
        }}
      >
        {typeof Notification !== 'undefined' && Notification.permission === 'granted'
          ? '已开启'
          : '授权开启'}
      </button>
    </SettingsRow>
  </SettingsSection>
);

export const GeneralTab: React.FC<{
  form: WebSettings;
  onPatch: (patch: Partial<WebSettings>) => void;
}> = ({ form, onPatch }) => (
  <div className="tn-settings-pane">
    <AppearanceSection form={form} onPatch={onPatch} />
    <NetworkSection form={form} onPatch={onPatch} />
  </div>
);
