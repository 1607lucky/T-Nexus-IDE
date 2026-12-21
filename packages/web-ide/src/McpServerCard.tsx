import React from 'react';
import type { McpServerItem } from './api';
import type { McpProbeServer } from './apiExtra';
import { EditIcon, TrashIcon } from './Icons';
import { ToggleSwitch } from './ToggleSwitch';

export const McpServerCard: React.FC<{
  server: McpServerItem;
  probe?: McpProbeServer;
  onEdit: () => void;
  onDelete: () => void;
  onToggle: (enabled: boolean) => void;
}> = ({ server, probe, onEdit, onDelete, onToggle }) => {
  const target = server.url || [server.command, ...(server.args ?? [])].filter(Boolean).join(' ');
  return (
    <div className={`tn-ext-card${server.enabled ? '' : ' disabled'}`}>
      <span className={`tn-ext-card-mark${probe ? (probe.online ? ' ok' : ' err') : ''}`}>
        {server.url ? 'HTTP' : 'CMD'}
      </span>
      <div className="tn-ext-card-body">
        <span className="tn-ext-card-name">{server.name}</span>
        <span className="tn-ext-card-meta" title={target}>
          {target || '未配置启动方式'}
        </span>
        {probe && (
          <span className={`tn-ext-card-status ${probe.online ? 'ok' : 'err'}`}>
            {probe.online
              ? `在线 · ${probe.tool_count} 个工具`
              : `离线${probe.error ? `（${probe.error}）` : ''}`}
          </span>
        )}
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
