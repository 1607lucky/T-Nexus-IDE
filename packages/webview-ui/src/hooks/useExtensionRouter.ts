import { useEffect, useRef } from 'react';
import { postToExtension } from '../services/vscode';
import { routeExtensionMessage, RouterSetters } from './sessionEvents';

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

export function useExtensionSync(setters: RouterSetters): void {
  const settersRef = useRef(setters);
  settersRef.current = setters;
  useEffect(() => {
    postToExtension('sessions/list');
    postToExtension('config/getModels');
    postToExtension('tabs/load');
    let queue: HostFrame[] = [];
    let raf: number | null = null;
    const flush = () => {
      raf = null;
      const pending = queue;
      queue = [];
      for (const frame of pending) {
        route(frame, settersRef.current);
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
        if (raf === null) {
          raf = window.requestAnimationFrame(flush);
        }
        return;
      }
      if (raf !== null) {
        window.cancelAnimationFrame(raf);
        flush();
      }
      route(data, settersRef.current);
    };
    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('message', onMessage);
      if (raf !== null) {
        window.cancelAnimationFrame(raf);
      }
    };
  }, []);
}

function route(frame: HostFrame, setters: RouterSetters): void {
  if (!frame.type) {
    return;
  }
  routeExtensionMessage({ type: frame.type, payload: frame.payload ?? {} }, setters);
}
