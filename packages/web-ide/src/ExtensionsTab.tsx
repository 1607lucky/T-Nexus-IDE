import React, { useState } from 'react';
import type { McpServerItem, RuleItem } from './api';
import {
  deleteMcpServer,
  deleteRule,
  getRuleContent,
  McpProbeServer,
  probeMcpServers,
  saveMcpServer,
  saveRule,
} from './apiExtra';

interface ExtensionsTabProps {
  rules: RuleItem[];
  servers: McpServerItem[];
  onToggleRule: (name: string, enabled: boolean) => void;
  onToggleMcp: (name: string, enabled: boolean) => void;
  onRulesChanged: (rules: RuleItem[]) => void;
  onServersChanged: (servers: McpServerItem[]) => void;
  onError: (msg: string) => void;
}

export const ExtensionsTab: React.FC<ExtensionsTabProps> = (p) => {
  const [editingRule, setEditingRule] = useState<{ name: string; content: string } | null>(null);
  const [showAddMcp, setShowAddMcp] = useState(false);
  const [mcpName, setMcpName] = useState('');
  const [mcpCmd, setMcpCmd] = useState('');
  const [mcpArgs, setMcpArgs] = useState('');
  const [mcpUrl, setMcpUrl] = useState('');
  const [probing, setProbing] = useState(false);
  const [probeMap, setProbeMap] = useState<Record<string, McpProbeServer>>({});

  const openRuleEditor = async (name: string) => {
    try {
      const res = await getRuleContent(name);
      setEditingRule({ name: res.name, content: res.content });
    } catch (err: unknown) {
      p.onError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleSaveRule = async () => {
    if (!editingRule || !editingRule.name.trim()) {
      return;
    }
    try {
      const res = await saveRule(editingRule.name.trim(), editingRule.content);
      p.onRulesChanged(res.rules);
      setEditingRule(null);
    } catch (err: unknown) {
      p.onError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDeleteRule = async (name: string) => {
    try {
      const res = await deleteRule(name);
      p.onRulesChanged(res.rules);
      if (editingRule?.name === name) {
        setEditingRule(null);
      }
    } catch (err: unknown) {
      p.onError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleAddMcp = async () => {
    try {
      const args = mcpArgs
        .split(/\s+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await saveMcpServer({
        name: mcpName.trim(),
        command: mcpCmd.trim(),
        args,
        url: mcpUrl.trim(),
      });
      p.onServersChanged(res.servers);
      setShowAddMcp(false);
      setMcpName('');
      setMcpCmd('');
      setMcpArgs('');
      setMcpUrl('');
    } catch (err: unknown) {
      p.onError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleDeleteMcp = async (name: string) => {
    try {
      const res = await deleteMcpServer(name);
      p.onServersChanged(res.servers);
    } catch (err: unknown) {
      p.onError(err instanceof Error ? err.message : String(err));
    }
  };

  const handleProbe = async () => {
    setProbing(true);
    try {
      const res = await probeMcpServers();
      const next: Record<string, McpProbeServer> = {};
      for (const s of res.servers ?? []) {
        next[s.name] = s;
      }
      setProbeMap(next);
    } catch (err: unknown) {
      p.onError(err instanceof Error ? err.message : String(err));
    } finally {
      setProbing(false);
    }
  };

  return (
    <div className="tn-settings-pane">
      <div className="tn-ext-block">
        <div className="tn-ext-head">
          <span className="tn-field-label">全局规则（~/.t-nexus/rules）</span>
          <button
            type="button"
            className="tn-btn-subtle"
            onClick={() => setEditingRule({ name: '', content: '---\nenabled: true\n---\n\n' })}
          >
            + 新建规则
          </button>
        </div>
        {editingRule && (
          <div className="tn-inline-box">
            <input
              value={editingRule.name}
              placeholder="规则文件名（如 coding-style.md）"
              onChange={(e) => setEditingRule({ ...editingRule, name: e.target.value })}
            />
            <textarea
              rows={5}
              value={editingRule.content}
              placeholder="输入规则 Markdown 内容..."
              onChange={(e) => setEditingRule({ ...editingRule, content: e.target.value })}
            />
            <div className="tn-modal-actions">
              <button type="button" className="tn-btn-subtle" onClick={() => setEditingRule(null)}>
                取消
              </button>
              <button
                type="button"
                className="tn-btn-primary"
                disabled={!editingRule.name.trim()}
                onClick={() => void handleSaveRule()}
              >
                保存规则
              </button>
            </div>
          </div>
        )}
        {p.rules.length === 0 ? (
          <div className="tn-target-empty">暂无全局规则文件，点击右上角「+ 新建规则」创建。</div>
        ) : (
          <div className="tn-toggle-list">
            {p.rules.map((rule) => (
              <div key={rule.name} className="tn-toggle-row">
                <span>{rule.name}</span>
                <div className="tn-ext-actions">
                  <button
                    type="button"
                    className="tn-mini-btn"
                    onClick={() => void openRuleEditor(rule.name)}
                  >
                    编辑
                  </button>
                  <button
                    type="button"
                    className="tn-mini-btn"
                    onClick={() => void handleDeleteRule(rule.name)}
                  >
                    删除
                  </button>
                  <input
                    type="checkbox"
                    checked={rule.enabled}
                    onChange={(e) => p.onToggleRule(rule.name, e.target.checked)}
                  />
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="tn-ext-block">
        <div className="tn-ext-head">
          <span className="tn-field-label">MCP 服务（~/.t-nexus/mcp.json）</span>
          <div className="tn-ext-actions">
            <button
              type="button"
              className="tn-btn-subtle"
              disabled={probing}
              onClick={() => void handleProbe()}
            >
              {probing ? '探测中...' : '探测状态'}
            </button>
            <button
              type="button"
              className="tn-btn-subtle"
              onClick={() => setShowAddMcp((v) => !v)}
            >
              + 添加 MCP
            </button>
          </div>
        </div>
        {showAddMcp && (
          <div className="tn-inline-box">
            <input
              value={mcpName}
              placeholder="服务名称（如 github）"
              onChange={(e) => setMcpName(e.target.value)}
            />
            <input
              value={mcpCmd}
              placeholder="Stdio 命令（如 npx）"
              onChange={(e) => setMcpCmd(e.target.value)}
            />
            <input
              value={mcpArgs}
              placeholder="命令参数（空格分隔，如 -y @modelcontextprotocol/server-github）"
              onChange={(e) => setMcpArgs(e.target.value)}
            />
            <input
              value={mcpUrl}
              placeholder="或 HTTP/SSE 地址（填写则忽略命令）"
              onChange={(e) => setMcpUrl(e.target.value)}
            />
            <div className="tn-modal-actions">
              <button type="button" className="tn-btn-subtle" onClick={() => setShowAddMcp(false)}>
                取消
              </button>
              <button
                type="button"
                className="tn-btn-primary"
                disabled={!mcpName.trim() || (!mcpCmd.trim() && !mcpUrl.trim())}
                onClick={() => void handleAddMcp()}
              >
                保存服务
              </button>
            </div>
          </div>
        )}
        {p.servers.length === 0 ? (
          <div className="tn-target-empty">尚未配置 MCP 服务，点击「+ 添加 MCP」新增。</div>
        ) : (
          <div className="tn-toggle-list">
            {p.servers.map((srv) => {
              const st = probeMap[srv.name];
              return (
                <div key={srv.name} className="tn-toggle-row">
                  <span className="tn-toggle-meta">
                    <strong>{srv.name}</strong>
                    {srv.command && <small>{srv.command}</small>}
                    {st && (
                      <small className={st.online ? 'tn-status-ok' : 'tn-status-err'}>
                        {st.online
                          ? `在线 · ${st.tool_count} 个工具`
                          : `离线${st.error ? `（${st.error}）` : ''}`}
                      </small>
                    )}
                  </span>
                  <div className="tn-ext-actions">
                    <button
                      type="button"
                      className="tn-mini-btn"
                      onClick={() => void handleDeleteMcp(srv.name)}
                    >
                      删除
                    </button>
                    <input
                      type="checkbox"
                      checked={srv.enabled}
                      onChange={(e) => p.onToggleMcp(srv.name, e.target.checked)}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};
