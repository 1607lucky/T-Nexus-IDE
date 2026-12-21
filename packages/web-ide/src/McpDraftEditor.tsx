import React from 'react';
import type { McpServerItem } from './api';
import { CloseIcon } from './Icons';

export type Transport = 'stdio' | 'http';

export interface McpDraft {
  name: string;
  transport: Transport;
  command: string;
  args: string;
  url: string;
}

export const EMPTY_MCP_DRAFT: McpDraft = {
  name: '',
  transport: 'stdio',
  command: '',
  args: '',
  url: '',
};

export function draftFromServer(srv: McpServerItem): McpDraft {
  return {
    name: srv.name,
    transport: srv.url ? 'http' : 'stdio',
    command: srv.command,
    args: (srv.args ?? []).join(' '),
    url: srv.url,
  };
}

export function draftCanSave(draft: McpDraft): boolean {
  if (!draft.name.trim()) {
    return false;
  }
  return draft.transport === 'http' ? Boolean(draft.url.trim()) : Boolean(draft.command.trim());
}

export const McpDraftEditor: React.FC<{
  draft: McpDraft;
  saving: boolean;
  onChange: (next: McpDraft) => void;
  onCancel: () => void;
  onSave: () => void;
}> = ({ draft, saving, onChange, onCancel, onSave }) => (
  <div className="tn-ext-editor">
    <div className="tn-ext-editor-head">
      <input
        className="tn-ext-editor-name"
        value={draft.name}
        placeholder="服务名称，如 github"
        onChange={(e) => onChange({ ...draft, name: e.target.value })}
      />
      <button type="button" className="tn-icon-ghost" aria-label="关闭" onClick={onCancel}>
        <CloseIcon size={14} />
      </button>
    </div>
    <div className="tn-segmented tn-segmented-2">
      <button
        type="button"
        className={draft.transport === 'stdio' ? 'active' : ''}
        onClick={() => onChange({ ...draft, transport: 'stdio' })}
      >
        Stdio 命令
      </button>
      <button
        type="button"
        className={draft.transport === 'http' ? 'active' : ''}
        onClick={() => onChange({ ...draft, transport: 'http' })}
      >
        HTTP / SSE
      </button>
    </div>
    {draft.transport === 'stdio' ? (
      <>
        <label className="tn-field">
          <span className="tn-field-label">启动命令</span>
          <input
            value={draft.command}
            placeholder="如 npx"
            onChange={(e) => onChange({ ...draft, command: e.target.value })}
          />
        </label>
        <label className="tn-field">
          <span className="tn-field-label">命令参数（空格分隔）</span>
          <input
            value={draft.args}
            placeholder="-y @modelcontextprotocol/server-github"
            onChange={(e) => onChange({ ...draft, args: e.target.value })}
          />
        </label>
      </>
    ) : (
      <label className="tn-field">
        <span className="tn-field-label">服务地址</span>
        <input
          value={draft.url}
          placeholder="https://example.com/mcp"
          onChange={(e) => onChange({ ...draft, url: e.target.value })}
        />
      </label>
    )}
    <div className="tn-ext-editor-foot">
      <span className="tn-ext-hint">保存后即可在会话中调用该服务的工具</span>
      <div className="tn-ext-actions">
        <button type="button" className="tn-btn-subtle" onClick={onCancel}>
          取消
        </button>
        <button
          type="button"
          className="tn-btn-primary"
          disabled={saving || !draftCanSave(draft)}
          onClick={onSave}
        >
          {saving ? '保存中...' : '保存服务'}
        </button>
      </div>
    </div>
  </div>
);
