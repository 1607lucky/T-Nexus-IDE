import { useEffect, useRef } from 'react';
import { postToHost } from '../services/host';
import { routeHostMessage, RouterSetters } from './sessionEvents';

interface HostFrame {
  type?: string;
  payload?: Record<string, unknown>;
}

function isStreamingFrame(frame: HostFrame): boolean {
  if (frame.type === 'agent/event') {
    const event = frame.payload?.event as { kind?: string } | undefined;
    return (
      event?.kind === 'reasoning_delta' ||
      event?.kind === 'text_delta' ||
      event?.kind === 'tool_output_delta'
    );
  }
  if (frame.type === 'chat/chunk') {
    return !frame.payload?.done;
  }
  return false;
}

export function useHostSync(setters: RouterSetters): void {
  const settersRef = useRef(setters);
  settersRef.current = setters;
  useEffect(() => {
    postToHost('sessions/list');
    postToHost('config/getModels');
    postToHost('tabs/load');
    let queue: HostFrame[] = [];
    let raf: number | null = null;
    let timer: number | null = null;
    const cancelPending = () => {
      if (raf !== null) {
        window.cancelAnimationFrame(raf);
        raf = null;
      }
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
    };
    const flush = () => {
      raf = null;
      timer = null;
      const pending = queue;
      queue = [];
      for (const frame of pending) {
        route(frame, settersRef.current);
      }
    };
    const scheduleFlush = () => {
      if (raf !== null || timer !== null) {
        return;
      }
      if (typeof document !== 'undefined' && document.hidden) {
        timer = window.setTimeout(flush, 100);
      } else {
        raf = window.requestAnimationFrame(flush);
      }
    };
    const onMessage = (event: MessageEvent) => {
      const data = event.data as HostFrame | undefined;
      if (!data?.type) {
        return;
      }
      if (data.type === 'ui/resumePrompt' && data.payload?.text) {
        window.dispatchEvent(
          new CustomEvent('tnexus-resume', { detail: String(data.payload.text) })
        );
      }
      if (isStreamingFrame(data)) {
        queue.push(data);
        scheduleFlush();
        return;
      }
      if (raf !== null || timer !== null) {
        cancelPending();
        flush();
      }
      route(data, settersRef.current);
    };
    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('message', onMessage);
      cancelPending();
    };
  }, []);
}

function route(frame: HostFrame, setters: RouterSetters): void {
  if (!frame.type) {
    return;
  }
  routeHostMessage({ type: frame.type, payload: frame.payload ?? {} }, setters);
}
