import { useEffect, useRef, useState } from 'react';
import { postToHost } from '@chat/services/host';
import type { ConnectionStateDetail } from './hostBridge';

interface HealthPayload {
  ok?: boolean;
  version?: string;
  webBuildId?: string;
}

async function fetchHealth(): Promise<HealthPayload | null> {
  try {
    const res = await fetch('/api/health', { cache: 'no-store' });
    if (!res.ok) {
      return null;
    }
    return (await res.json()) as HealthPayload;
  } catch {
    return null;
  }
}

export function useConnectionHealth(opts: {
  onFullRefresh: () => void;
  onNotify: (msg: string, kind?: 'info' | 'success' | 'error') => void;
}) {
  const [status, setStatus] = useState<'connected' | 'reconnecting'>('connected');
  const [attempt, setAttempt] = useState(0);
  const [frontendOutdated, setFrontendOutdated] = useState(false);
  const initialBuildRef = useRef<string | null>(null);
  const refreshRef = useRef(opts.onFullRefresh);
  refreshRef.current = opts.onFullRefresh;
  const notifyRef = useRef(opts.onNotify);
  notifyRef.current = opts.onNotify;

  useEffect(() => {
    void fetchHealth().then((h) => {
      if (h?.webBuildId) {
        initialBuildRef.current = h.webBuildId;
      }
    });
  }, []);

  useEffect(() => {
    const onState = (e: Event) => {
      const detail = (e as CustomEvent<ConnectionStateDetail>).detail;
      if (!detail) {
        return;
      }
      setStatus(detail.status);
      setAttempt(detail.attempt);
    };

    const onMessage = (event: MessageEvent) => {
      const data = event.data as { type?: string; payload?: { reconnected?: boolean } } | undefined;
      if (data?.type !== 'ui/resyncRequired' || !data.payload?.reconnected) {
        return;
      }
      refreshRef.current();
      postToHost('sessions/list');
      postToHost('config/getModels');
      void fetchHealth().then((h) => {
        const nextBuild = h?.webBuildId ?? null;
        if (initialBuildRef.current && nextBuild && nextBuild !== initialBuildRef.current) {
          setFrontendOutdated(true);
        } else {
          notifyRef.current('已重新连接到本地服务', 'success');
        }
      });
    };

    window.addEventListener('tnexus-connection-state', onState);
    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('tnexus-connection-state', onState);
      window.removeEventListener('message', onMessage);
    };
  }, []);

  const retryNow = () => {
    window.dispatchEvent(new Event('tnexus-reconnect-now'));
  };

  return { status, attempt, frontendOutdated, retryNow };
}
