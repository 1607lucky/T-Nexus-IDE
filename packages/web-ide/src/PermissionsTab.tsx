import React, { useState } from 'react';
import { PermissionMode, WebSettings } from './api';
import { CloseIcon } from './Icons';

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
      <label className="tn-field">
        <span className="tn-field-label">权限审批档位</span>
        <select
          value={form.permission_mode}
          onChange={(e) => onPatch({ permission_mode: e.target.value as PermissionMode })}
        >
          <option value="ask">Ask（默认：只读安全命令自动放行，副作用命令与删除文件需审核）</option>
          <option value="auto">Auto（常规命令自动放行，高危破坏性命令仍需审核）</option>
          <option value="always">Always（全部自动放行，仅受黑名单规则拦截）</option>
        </select>
      </label>

      <label className="tn-toggle-row">
        <span className="tn-toggle-meta">
          <strong>允许联网搜索与网页抓取</strong>
          <small>开启后 Agent 可使用 web_search / web_fetch 获取最新文档与资料</small>
        </span>
        <input
          type="checkbox"
          checked={form.allow_network}
          onChange={(e) => onPatch({ allow_network: e.target.checked })}
        />
      </label>

      <RuleListEditor
        label="始终允许规则（Allow List）"
        placeholder="例如：cargo test / npm run / mcp:github"
        items={form.allow_commands}
        value={allowInput}
        onChange={setAllowInput}
        onAdd={addAllow}
        onRemove={(item) =>
          onPatch({ allow_commands: form.allow_commands.filter((x) => x !== item) })
        }
      />

      <RuleListEditor
        label="始终拒绝规则（Deny List）"
        placeholder="例如：rm -rf / git push --force"
        items={form.deny_commands}
        value={denyInput}
        onChange={setDenyInput}
        onAdd={addDeny}
        onRemove={(item) =>
          onPatch({ deny_commands: form.deny_commands.filter((x) => x !== item) })
        }
      />
    </div>
  );
};

const RuleListEditor: React.FC<{
  label: string;
  placeholder: string;
  items: string[];
  value: string;
  onChange: (value: string) => void;
  onAdd: () => void;
  onRemove: (item: string) => void;
}> = ({ label, placeholder, items, value, onChange, onAdd, onRemove }) => (
  <div className="tn-field">
    <span className="tn-field-label">{label}</span>
    <div className="tn-input-row">
      <input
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
