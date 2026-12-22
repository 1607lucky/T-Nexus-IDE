import { setHostPoster } from '@chat/services/host';

export interface ConnectionStateDetail {
  status: 'connected' | 'reconnecting';
  attempt: number;
}

const BACKOFF_MS = [800, 1500, 3000, 5000, 8000];

function emitConnectionState(detail: ConnectionStateDetail): void {
  window.dispatchEvent(
    new CustomEvent<ConnectionStateDetail>('tnexus-connection-state', { detail })
  );
}

export function connectHostBridge(): () => void {
  const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
  const url = `${protocol}://${window.location.host}/api/host`;
  const queue: unknown[] = [];
  let socket: WebSocket | null = null;
  let closed = false;
  let reconnectTimer: number | null = null;
  let hasConnected = false;
  let consecutiveFailures = 0;

  const flush = () => {
    while (queue.length > 0 && socket && socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(queue.shift()));
    }
  };

  setHostPoster((msg: unknown) => {
    if (socket && socket.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify(msg));
      return;
    }
    if (queue.length >= 200) {
      queue.shift();
    }
    queue.push(msg);
  });

  const clearReconnectTimer = () => {
    if (reconnectTimer !== null) {
      window.clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  };

  const openSocket = () => {
    if (closed) {
      return;
    }
    clearReconnectTimer();
    if (
      socket &&
      (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }
    const ws = new WebSocket(url);
    socket = ws;

    ws.addEventListener('open', () => {
      const reconnected = hasConnected;
      hasConnected = true;
      consecutiveFailures = 0;
      emitConnectionState({ status: 'connected', attempt: 0 });
      flush();
      if (reconnected) {
        window.dispatchEvent(
          new MessageEvent('message', {
            data: { type: 'ui/resyncRequired', payload: { reconnected: true } },
          })
        );
      }
    });

    ws.addEventListener('message', (event) => {
      try {
        const data = JSON.parse(String(event.data)) as { type?: string };
        window.dispatchEvent(new MessageEvent('message', { data }));
        if (data.type === 'workspace/file') {
          window.dispatchEvent(new CustomEvent('tnexus-open-file', { detail: data }));
        } else if (data.type === 'ui/openSettings') {
          window.dispatchEvent(new CustomEvent('tnexus-open-settings'));
        } else if (data.type === 'ui/openExternal') {
          const externalUrl = String((data as { payload?: { url?: string } }).payload?.url || '');
          if (/^(https?:\/\/|mailto:)/i.test(externalUrl)) {
            window.open(externalUrl, '_blank', 'noopener,noreferrer');
          }
        } else if (data.type === 'checkpoint/diffResult') {
          window.dispatchEvent(
            new CustomEvent('tnexus-open-diff', {
              detail: (data as { payload?: unknown }).payload,
            })
          );
        }
      } catch (err) {
        console.debug('ignored malformed host frame', err);
      }
    });

    ws.addEventListener('close', () => {
      if (closed) {
        return;
      }
      consecutiveFailures += 1;
      if (hasConnected) {
        emitConnectionState({ status: 'reconnecting', attempt: consecutiveFailures });
      }
      // Only mark in-flight sessions interrupted after sustained disconnect;
      // transient blips (sleep/network switch) resync cleanly on reconnect.
      if (consecutiveFailures === 3) {
        window.dispatchEvent(
          new MessageEvent('message', { data: { type: 'ui/daemonRestarted', payload: {} } })
        );
      }
      const delay = BACKOFF_MS[Math.min(consecutiveFailures - 1, BACKOFF_MS.length - 1)];
      reconnectTimer = window.setTimeout(openSocket, delay);
    });
  };

  const retryNow = () => {
    if (closed) {
      return;
    }
    if (!socket || socket.readyState === WebSocket.CLOSED) {
      openSocket();
    }
  };

  const onVisible = () => {
    if (document.visibilityState === 'visible') {
      retryNow();
    }
  };

  window.addEventListener('online', retryNow);
  document.addEventListener('visibilitychange', onVisible);
  window.addEventListener('tnexus-reconnect-now', retryNow);

  openSocket();

  return () => {
    closed = true;
    clearReconnectTimer();
    window.removeEventListener('online', retryNow);
    document.removeEventListener('visibilitychange', onVisible);
    window.removeEventListener('tnexus-reconnect-now', retryNow);
    socket?.close();
  };
}
