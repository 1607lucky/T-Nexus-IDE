import React, { useState } from 'react';
import type { McpServerItem } from './api';
import { PlusIcon, RefreshIcon } from './Icons';
import { draftFromServer, EMPTY_MCP_DRAFT, McpDraft, McpDraftEditor } from './McpDraftEditor';
import { McpServerCard } from './McpServerCard';
import { useMcpActions } from './useMcpActions';

interface McpSectionProps {
  servers: McpServerItem[];
  onToggle: (name: string, enabled: boolean) => void;
  onChanged: (servers: McpServerItem[]) => void;
  onError: (msg: string) => void;
}

export const McpSection: React.FC<McpSectionProps> = (p) => {
  const [draft, setDraft] = useState<McpDraft | null>(null);
  const { probing, probeMap, saving, save, remove, probe } = useMcpActions(
    p.servers,
    p.onChanged,
    p.onError
  );
  const hasEnabled = p.servers.some((s) => s.enabled);

  const openDraft = (srv?: McpServerItem) =>
    setDraft(srv ? draftFromServer(srv) : { ...EMPTY_MCP_DRAFT });

  return (
    <section className="tn-ext-section">
      <header className="tn-ext-section-head">
        <div className="tn-ext-section-title">
          <h3>MCP 服务</h3>
          <p>通过 Model Context Protocol 接入外部工具，配置保存在 ~/.t-nexus/mcp.json</p>
        </div>
        <div className="tn-ext-actions">
          <button
            type="button"
            className="tn-btn-subtle"
            disabled={probing || !hasEnabled}
            onClick={() => void probe()}
          >
            <RefreshIcon size={13} />
            <span>{probing ? '检测中...' : '立即检测'}</span>
          </button>
          <button type="button" className="tn-btn-subtle" onClick={() => openDraft()}>
            <PlusIcon size={13} />
            <span>添加服务</span>
          </button>
        </div>
      </header>

      {draft && (
        <McpDraftEditor
          draft={draft}
          saving={saving}
          onChange={setDraft}
          onCancel={() => setDraft(null)}
          onSave={() => void save(draft, () => setDraft(null))}
        />
      )}

      {p.servers.length === 0 ? (
        <div className="tn-ext-empty">
          尚未配置 MCP 服务。点击「添加服务」接入 GitHub、文件系统等工具。
        </div>
      ) : (
        <div className="tn-ext-cards">
          {p.servers.map((srv) => (
            <McpServerCard
              key={srv.name}
              server={srv}
              probe={probeMap[srv.name]}
              probing={probing && !probeMap[srv.name]}
              onEdit={() => openDraft(srv)}
              onDelete={() => void remove(srv.name)}
              onToggle={(enabled) => p.onToggle(srv.name, enabled)}
            />
          ))}
        </div>
      )}
    </section>
  );
};
