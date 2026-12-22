import React, { useState } from 'react';
import { WebSettings } from './api';
import { SettingsRow } from './SettingsRow';
import { SettingsSection } from './SettingsSection';

const WINDOW_PRESETS: { label: string; value: number | null }[] = [
  { label: '自动', value: null },
  { label: '32k', value: 32_000 },
  { label: '64k', value: 64_000 },
  { label: '128k', value: 128_000 },
  { label: '200k', value: 200_000 },
  { label: '1M', value: 1_000_000 },
];

function formatWindowTokens(tokens: number): string {
  if (tokens >= 1_000_000) {
    return `${(tokens / 1_000_000).toFixed(tokens % 1_000_000 === 0 ? 0 : 1)}M`;
  }
  return `${Math.round(tokens / 1000)}k`;
}

function autoWindowMeta(form: WebSettings): {
  detected: boolean;
  value: string;
  tag: string;
  tip: string;
} {
  const value = formatWindowTokens(form.resolved_context_window ?? 128_000);
  if (form.resolved_context_source === 'probed') {
    return {
      detected: true,
      value,
      tag: '接口返回',
      tip: '来自服务商 /models 元数据或运行时校准',
    };
  }
  if (form.resolved_context_source === 'builtin') {
    return { detected: true, value, tag: '模型识别', tip: '根据当前模型名称自动匹配' };
  }
  return {
    detected: false,
    value,
    tag: '默认估算',
    tip: '未在接口中读取到上限，可在上方点击「测试连接」探测；超限时也会自动校准',
  };
}

export const ContextSettingsSection: React.FC<{
  form: WebSettings;
  onPatch: (patch: Partial<WebSettings>) => void;
}> = ({ form, onPatch }) => {
  const manualWindow =
    form.context_window_tokens === undefined || form.context_window_tokens === null
      ? null
      : form.context_window_tokens;
  const isPreset = WINDOW_PRESETS.some((p) => p.value === manualWindow);
  const [customOpen, setCustomOpen] = useState(false);
  const showCustom = customOpen || !isPreset;
  const windowValue = manualWindow === null ? '' : String(manualWindow);
  const outputValue =
    form.max_output_tokens === undefined || form.max_output_tokens === null
      ? ''
      : String(form.max_output_tokens);
  const parsePositiveInt = (raw: string): number | null => {
    const parsed = Number.parseInt(raw, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  };
  const meta = autoWindowMeta(form);

  return (
    <SettingsSection title="上下文">
      <SettingsRow
        title="上下文窗口"
        description="决定历史压缩时机；选「自动」即可，无需手动估算"
        stacked
      >
        <div className="tn-segment-bar" role="radiogroup" aria-label="上下文窗口">
          {WINDOW_PRESETS.map((preset) => {
            const active = !showCustom && manualWindow === preset.value;
            return (
              <button
                key={preset.label}
                type="button"
                role="radio"
                aria-checked={active}
                className={`tn-segment-item${active ? ' active' : ''}`}
                onClick={() => {
                  setCustomOpen(false);
                  onPatch({ context_window_tokens: preset.value });
                }}
              >
                {preset.label}
              </button>
            );
          })}
          <button
            type="button"
            role="radio"
            aria-checked={showCustom}
            className={`tn-segment-item${showCustom ? ' active' : ''}`}
            onClick={() => setCustomOpen(true)}
          >
            自定义
          </button>
        </div>

        {manualWindow === null && !showCustom && (
          <div className={`tn-context-meta${meta.detected ? ' detected' : ''}`} title={meta.tip}>
            <span className="tn-context-meta-dot" aria-hidden="true" />
            <span className="tn-context-meta-model">{form.model || '当前模型'}</span>
            <span className="tn-context-meta-val">{meta.value}</span>
            <span className="tn-context-meta-tag">{meta.tag}</span>
          </div>
        )}

        {showCustom && (
          <div className="tn-unit-input">
            <input
              className="tn-input"
              type="text"
              inputMode="numeric"
              value={windowValue}
              placeholder="例如 128000"
              onChange={(e) => {
                const digits = e.target.value.replace(/\D+/g, '');
                onPatch({ context_window_tokens: digits === '' ? null : parsePositiveInt(digits) });
              }}
            />
            <span className="tn-unit-suffix">tokens</span>
          </div>
        )}
      </SettingsRow>
      <SettingsRow title="单轮最大输出" description="留空使用服务商默认值（Max 模式 16384）">
        <div className="tn-unit-input">
          <input
            className="tn-input"
            type="text"
            inputMode="numeric"
            value={outputValue}
            placeholder="默认"
            onChange={(e) => {
              const digits = e.target.value.replace(/\D+/g, '');
              onPatch({ max_output_tokens: digits === '' ? null : parsePositiveInt(digits) });
            }}
          />
          <span className="tn-unit-suffix">tokens</span>
        </div>
      </SettingsRow>
    </SettingsSection>
  );
};
