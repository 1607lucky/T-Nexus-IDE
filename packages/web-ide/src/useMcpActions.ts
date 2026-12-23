import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { McpServerItem } from './api';
import { deleteMcpServer, McpProbeServer, probeMcpServers, saveMcpServer } from './apiExtra';
import { draftCanSave, McpDraft } from './McpDraftEditor';

const POLL_INTERVAL_MS = 10_000;

type ProbeSource = 'init' | 'poll' | 'manual';

function useMcpLiveProbe(servers: McpServerItem[], onError: (msg: string) => void) {
  const [probing, setProbing] = useState(false);
  const [probeMap, setProbeMap] = useState<Record<string, McpProbeServer>>({});

  const mountedRef = useRef(true);
  const inFlightRef = useRef(false);
  const seqRef = useRef(0);
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const serverKey = useMemo(
    () =>
      servers
        .map(
          (s) => `${s.name}:${s.enabled ? 1 : 0}:${s.url}:${s.command}:${(s.args ?? []).join('\0')}`
        )
        .join('|'),
    [servers]
  );
  const hasEnabled = useMemo(() => servers.some((s) => s.enabled), [servers]);

  const runProbe = useCallback(async (source: ProbeSource) => {
    if (source === 'poll' && inFlightRef.current) {
      return;
    }
    const seq = ++seqRef.current;
    inFlightRef.current = true;
    if (mountedRef.current) {
      setProbing(true);
    }
    try {
      const res = await probeMcpServers();
      if (!mountedRef.current || seq !== seqRef.current) {
        return;
      }
      const next: Record<string, McpProbeServer> = {};
      for (const s of res.servers ?? []) {
        next[s.name] = s;
      }
      setProbeMap(next);
    } catch (err: unknown) {
      if (source === 'manual' && mountedRef.current) {
        onErrorRef.current(err instanceof Error ? err.message : String(err));
      }
    } finally {
      if (seq === seqRef.current) {
        inFlightRef.current = false;
        if (mountedRef.current) {
          setProbing(false);
        }
      }
    }
  }, []);

  useEffect(() => {
    if (!hasEnabled) {
      seqRef.current += 1;
      inFlightRef.current = false;
      setProbeMap({});
      setProbing(false);
      return;
    }

    void runProbe('init');
    const triggerPoll = () => {
      if (document.visibilityState === 'visible') {
        void runProbe('poll');
      }
    };
    const timer = window.setInterval(triggerPoll, POLL_INTERVAL_MS);
    document.addEventListener('visibilitychange', triggerPoll);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', triggerPoll);
    };
  }, [hasEnabled, serverKey, runProbe]);

  const probe = useCallback(() => runProbe('manual'), [runProbe]);
  return { probing, probeMap, probe };
}

export function useMcpActions(
  servers: McpServerItem[],
  onChanged: (servers: McpServerItem[]) => void,
  onError: (msg: string) => void
) {
  const { probing, probeMap, probe } = useMcpLiveProbe(servers, onError);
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

  return { probing, probeMap, saving, save, remove, probe };
}
