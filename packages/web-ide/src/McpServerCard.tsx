import React from 'react';
import type { McpServerItem } from './api';
import type { McpProbeServer } from './apiExtra';
import { EditIcon, TrashIcon } from './Icons';
import { ToggleSwitch } from './ToggleSwitch';

const McpStatusLine: React.FC<{
  disabled: boolean;
  probe?: McpProbeServer;
  probing?: boolean;
}> = ({ disabled, probe, probing }) => {
  if (disabled) {
    return (
      <span className="tn-ext-card-status muted">
        <span className="tn-ext-card-status-text">已停用</span>
      </span>
    );
  }
  if (probe?.connected) {
    return (
      <span className="tn-ext-card-status ok">
        <span className="tn-ext-status-dot ok" aria-hidden="true" />
        <span className="tn-ext-card-status-text">在线 · {probe.tool_count} 个工具</span>
      </span>
    );
  }
  if (probe) {
    return (
      <span className="tn-ext-card-status err" title={probe.error ?? undefined}>
        <span className="tn-ext-status-dot err" aria-hidden="true" />
        <span className="tn-ext-card-status-text">
          离线{probe.error ? ` · ${probe.error}` : ''}
        </span>
      </span>
    );
  }
  if (probing) {
    return (
      <span className="tn-ext-card-status pending">
        <span className="tn-ext-status-dot pending" aria-hidden="true" />
        <span className="tn-ext-card-status-text">检测中…</span>
      </span>
    );
  }
  return null;
};

export const McpServerCard: React.FC<{
  server: McpServerItem;
  probe?: McpProbeServer;
  probing?: boolean;
  onEdit: () => void;
  onDelete: () => void;
  onToggle: (enabled: boolean) => void;
}> = ({ server, probe, probing, onEdit, onDelete, onToggle }) => {
  const target = server.url || [server.command, ...(server.args ?? [])].filter(Boolean).join(' ');
  const isDisabled = !server.enabled || Boolean(probe?.disabled);
  const markTone = isDisabled || !probe ? '' : probe.connected ? ' ok' : ' err';

  return (
    <div className={`tn-ext-card${server.enabled ? '' : ' disabled'}`}>
      <span className={`tn-ext-card-mark${markTone}`}>{server.url ? 'HTTP' : 'CMD'}</span>
      <div className="tn-ext-card-body">
        <span className="tn-ext-card-name">{server.name}</span>
        <span className="tn-ext-card-meta" title={target}>
          {target || '未配置启动方式'}
        </span>
        <McpStatusLine disabled={isDisabled} probe={probe} probing={probing} />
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
          checked={server.enabled}
          label={`${server.enabled ? '停用' : '启用'}服务 ${server.name}`}
          onChange={onToggle}
        />
      </div>
    </div>
  );
};
