import { useState } from 'react';
import type { McpServerItem } from './api';
import { deleteMcpServer, McpProbeServer, probeMcpServers, saveMcpServer } from './apiExtra';
import { draftCanSave, McpDraft } from './McpDraftEditor';

export function useMcpActions(
  onChanged: (servers: McpServerItem[]) => void,
  onError: (msg: string) => void
) {
  const [probing, setProbing] = useState(false);
  const [probeMap, setProbeMap] = useState<Record<string, McpProbeServer>>({});
  const [saving, setSaving] = useState(false);

  const save = async (draft: McpDraft, done: () => void) => {
    if (!draftCanSave(draft)) {
      return;
    }
    const args = draft.args
      .split(/\s+/)
      .map((s) => s.trim())
      .filter(Boolean);
    setSaving(true);
    try {
      const res = await saveMcpServer({
        name: draft.name.trim(),
        command: draft.transport === 'stdio' ? draft.command.trim() : '',
        args: draft.transport === 'stdio' ? args : [],
        url: draft.transport === 'http' ? draft.url.trim() : '',
      });
      onChanged(res.servers);
      done();
    } catch (err: unknown) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setSaving(false);
    }
  };

  const remove = async (name: string) => {
    if (!window.confirm(`删除 MCP 服务「${name}」？`)) {
      return;
    }
    try {
      const res = await deleteMcpServer(name);
      onChanged(res.servers);
    } catch (err: unknown) {
      onError(err instanceof Error ? err.message : String(err));
    }
  };

  const probe = async () => {
    setProbing(true);
    try {
      const res = await probeMcpServers();
      const next: Record<string, McpProbeServer> = {};
      for (const s of res.servers ?? []) {
        next[s.name] = s;
      }
      setProbeMap(next);
    } catch (err: unknown) {
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setProbing(false);
    }
  };

  return { probing, probeMap, saving, save, remove, probe };
}
