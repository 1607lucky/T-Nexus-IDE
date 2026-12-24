import React, { useState } from 'react';
import { PermissionMode, WebSettings } from './api';
import { CloseIcon } from './Icons';
import { SettingsRow } from './SettingsRow';
import { SettingsSection } from './SettingsSection';
import { ToggleSwitch } from './ToggleSwitch';

const MODES: { value: PermissionMode; label: string; desc: string }[] = [
  { value: 'ask', label: 'Ask', desc: '只读命令自动放行，副作用命令需审核' },
  { value: 'auto', label: 'Auto', desc: '常规命令自动放行，高危命令需审核' },
  { value: 'always', label: 'Always', desc: '全部自动放行，仅受拒绝清单拦截' },
];

export const PermissionsTab: React.FC<{
  form: WebSettings;
  onPatch: (patch: Partial<WebSettings>) => void;
}> = ({ form, onPatch }) => {
  const [allowInput, setAllowInput] = useState('');
  const [denyInput, setDenyInput] = useState('');

  const addAllow = () => {
    const val = allowInput.trim();
    if (!val || form.allow_commands.includes(val)) {
      return;
    }
    onPatch({ allow_commands: [...form.allow_commands, val] });
    setAllowInput('');
  };

  const addDeny = () => {
    const val = denyInput.trim();
    if (!val || form.deny_commands.includes(val)) {
      return;
    }
    onPatch({ deny_commands: [...form.deny_commands, val] });
    setDenyInput('');
  };

  return (
    <div className="tn-settings-pane">
      <SettingsSection title="权限审批">
        <SettingsRow
          title="默认审批档位"
          description="新建会话的默认权限模式；各会话可在输入框工具栏单独切换，互不影响（只读模式无需审批）"
          stacked
        >
          <div className="tn-segment-cards" role="radiogroup" aria-label="审批档位">
            {MODES.map((mode) => {
              const active = form.permission_mode === mode.value;
              return (
                <button
                  key={mode.value}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  className={`tn-segment-card${active ? ' active' : ''}`}
                  onClick={() => onPatch({ permission_mode: mode.value })}
                >
                  <span className="tn-segment-card-head">
                    <span className="tn-segment-card-title">{mode.label}</span>
                    <span className="tn-radio-dot" aria-hidden="true" />
                  </span>
                  <span className="tn-segment-card-desc">{mode.desc}</span>
                </button>
              );
            })}
          </div>
        </SettingsRow>
        <SettingsRow title="允许联网搜索" description="开启后 Agent 可使用 web_search / web_fetch">
          <ToggleSwitch
            checked={form.allow_network}
            label="允许联网搜索"
            onChange={(next) => onPatch({ allow_network: next })}
          />
        </SettingsRow>
      </SettingsSection>

      <SettingsSection title="允许清单">
        <SettingsRow title="始终放行的命令" description="这些命令不再询问，直接执行" stacked>
          <RuleListEditor
            placeholder="例如：cargo test / npm run / mcp:github"
            items={form.allow_commands}
            value={allowInput}
            onChange={setAllowInput}
            onAdd={addAllow}
            onRemove={(item) =>
              onPatch({ allow_commands: form.allow_commands.filter((x) => x !== item) })
            }
          />
        </SettingsRow>
      </SettingsSection>

      <SettingsSection title="拒绝清单">
        <SettingsRow title="始终拦截的命令" description="优先级最高，命中后不会执行" stacked>
          <RuleListEditor
            placeholder="例如：rm -rf / git push --force"
            items={form.deny_commands}
            value={denyInput}
            onChange={setDenyInput}
            onAdd={addDeny}
            onRemove={(item) =>
              onPatch({ deny_commands: form.deny_commands.filter((x) => x !== item) })
            }
          />
        </SettingsRow>
      </SettingsSection>
    </div>
  );
};

const RuleListEditor: React.FC<{
  placeholder: string;
  items: string[];
  value: string;
  onChange: (value: string) => void;
  onAdd: () => void;
  onRemove: (item: string) => void;
}> = ({ placeholder, items, value, onChange, onAdd, onRemove }) => (
  <div className="tn-rule-editor">
    <div className="tn-input-row">
      <input
        className="tn-input"
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) {
            return;
          }
          if (e.key === 'Enter') {
            e.preventDefault();
            onAdd();
          }
        }}
      />
      <button type="button" className="tn-btn-subtle" onClick={onAdd}>
        添加
      </button>
    </div>
    {items.length > 0 && (
      <div className="tn-preset-row">
        {items.map((item) => (
          <span key={item} className="tn-rule-chip">
            <span>{item}</span>
            <button
              type="button"
              className="tn-icon-ghost"
              aria-label={`移除 ${item}`}
              onClick={() => onRemove(item)}
            >
              <CloseIcon size={11} />
            </button>
          </span>
        ))}
      </div>
    )}
  </div>
);
