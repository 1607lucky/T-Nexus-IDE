import React from 'react';
import { ConnectionTestResult, ThemeMode, WebSettings } from './api';

const PRESETS = [
  { label: 'OpenAI', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o' },
  { label: 'DeepSeek', baseUrl: 'https://api.deepseek.com', model: 'deepseek-chat' },
  { label: 'Anthropic', baseUrl: 'https://api.anthropic.com', model: 'claude-3-7-sonnet-latest' },
  {
    label: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    model: 'anthropic/claude-3.7-sonnet',
  },
  { label: 'Mock（本地演示）', baseUrl: '', model: 'mock' },
];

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
    <div className="tn-field">
      <span className="tn-field-label">快捷供应商预设</span>
      <div className="tn-preset-row">
        {PRESETS.map((preset) => (
          <button
            key={preset.label}
            type="button"
            className="tn-chip-btn"
            onClick={() => onPatch({ base_url: preset.baseUrl, model: preset.model })}
          >
            {preset.label}
          </button>
        ))}
      </div>
    </div>

    <label className="tn-field">
      <span className="tn-field-label">API Base URL</span>
      <input
        value={form.base_url}
        placeholder="https://api.openai.com/v1"
        onChange={(e) => onPatch({ base_url: e.target.value })}
      />
    </label>

    <label className="tn-field">
      <span className="tn-field-label">API Key</span>
      <div className="tn-input-row">
        <input
          type={showKey ? 'text' : 'password'}
          value={form.api_key}
          placeholder="sk-..."
          onChange={(e) => onPatch({ api_key: e.target.value })}
        />
        <button type="button" className="tn-btn-subtle" onClick={onToggleKey}>
          {showKey ? '隐藏' : '显示'}
        </button>
      </div>
    </label>

    <div className="tn-form-grid">
      <label className="tn-field">
        <span className="tn-field-label">默认模型</span>
        <input
          value={form.model}
          placeholder="gpt-4o"
          onChange={(e) => onPatch({ model: e.target.value })}
        />
      </label>
      <label className="tn-field">
        <span className="tn-field-label">备用模型（可选）</span>
        <input
          value={form.fallback_model}
          placeholder="主模型失败时自动切换"
          onChange={(e) => onPatch({ fallback_model: e.target.value })}
        />
      </label>
    </div>

    <label className="tn-field">
      <span className="tn-field-label">可选模型列表（逗号或换行分隔）</span>
      <textarea rows={2} value={modelsText} onChange={(e) => onModelsTextChange(e.target.value)} />
    </label>

    <div className="tn-test-row">
      <button type="button" className="tn-btn-subtle" onClick={onTest} disabled={testing}>
        {testing ? '正在测试连接...' : '测试 API 连接'}
      </button>
      {testResult && (
        <span className={testResult.ok ? 'tn-status-ok' : 'tn-status-err'}>
          {testResult.message}
        </span>
      )}
    </div>
  </div>
);

export const GeneralTab: React.FC<{
  form: WebSettings;
  onPatch: (patch: Partial<WebSettings>) => void;
}> = ({ form, onPatch }) => (
  <div className="tn-settings-pane">
    <div className="tn-form-grid">
      <label className="tn-field">
        <span className="tn-field-label">界面语言</span>
        <select
          value={form.language}
          onChange={(e) => onPatch({ language: e.target.value as 'zh-CN' | 'en' })}
        >
          <option value="zh-CN">简体中文</option>
          <option value="en">English</option>
        </select>
      </label>
      <label className="tn-field">
        <span className="tn-field-label">外观主题</span>
        <select
          value={form.theme}
          onChange={(e) => onPatch({ theme: e.target.value as ThemeMode })}
        >
          <option value="dark">深色（Dark）</option>
          <option value="light">浅色（Light）</option>
          <option value="system">跟随系统</option>
        </select>
      </label>
    </div>

    <label className="tn-field">
      <span className="tn-field-label">本地代码编辑器（用于查看项目与 AI 引用的代码文件）</span>
      <select
        value={form.external_editor}
        onChange={(e) => onPatch({ external_editor: e.target.value })}
      >
        <option value="cursor">Cursor（cursor -g）</option>
        <option value="code">VS Code（code -g）</option>
        <option value="open">系统默认应用（open）</option>
      </select>
    </label>

    <label className="tn-field">
      <span className="tn-field-label">网络代理（可选）</span>
      <input
        value={form.proxy_url}
        placeholder="例如：http://127.0.0.1:7890"
        onChange={(e) => onPatch({ proxy_url: e.target.value })}
      />
    </label>

    <div className="tn-field">
      <span className="tn-field-label">后台任务桌面提醒</span>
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
          ? '已开启桌面通知'
          : '授权开启浏览器桌面通知'}
      </button>
    </div>

    <label className="tn-field">
      <span className="tn-field-label">更新发布仓库（GitHub owner/repo）</span>
      <input
        value={form.update_repo}
        placeholder="1607lucky/T-Nexus-IDE"
        onChange={(e) => onPatch({ update_repo: e.target.value })}
      />
    </label>

    <label className="tn-field tn-check-field">
      <input
        type="checkbox"
        checked={form.auto_check_updates}
        onChange={(e) => onPatch({ auto_check_updates: e.target.checked })}
      />
      <span>启动时自动检查更新（每 24 小时最多一次）</span>
    </label>
  </div>
);
