import React from 'react';
import type { RuleItem } from './api';
import { EditIcon, TrashIcon } from './Icons';
import { ToggleSwitch } from './ToggleSwitch';

export const RuleCard: React.FC<{
  rule: RuleItem;
  onEdit: () => void;
  onDelete: () => void;
  onToggle: (enabled: boolean) => void;
}> = ({ rule, onEdit, onDelete, onToggle }) => (
  <div className={`tn-ext-card${rule.enabled ? '' : ' disabled'}`}>
    <span className="tn-ext-card-mark">MD</span>
    <div className="tn-ext-card-body">
      <span className="tn-ext-card-name">{rule.name}</span>
      <span className="tn-ext-card-meta">{rule.enabled ? '已启用' : '已停用'}</span>
    </div>
    <div className="tn-ext-card-actions">
      <button
        type="button"
        className="tn-icon-ghost"
        title="编辑"
        aria-label="编辑"
        onClick={onEdit}
      >
        <EditIcon size={14} />
      </button>
      <button
        type="button"
        className="tn-icon-ghost danger"
        title="删除"
        aria-label="删除"
        onClick={onDelete}
      >
        <TrashIcon size={14} />
      </button>
      <ToggleSwitch
        checked={rule.enabled}
        label={`${rule.enabled ? '停用' : '启用'}规则 ${rule.name}`}
        onChange={onToggle}
      />
    </div>
  </div>
);
