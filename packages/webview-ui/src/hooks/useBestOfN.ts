import { useEffect, useRef } from 'react';

export function useBestOfN(sendPrompt: (text: string) => void, openNewTab: () => void): void {
  const sendRef = useRef(sendPrompt);
  const openRef = useRef(openNewTab);
  sendRef.current = sendPrompt;
  openRef.current = openNewTab;

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.data?.type !== 'ui/bestOfN') {
        return;
      }
      const n = Math.max(2, Math.min(3, Number(event.data.payload?.n || 2)));
      const text = String(event.data.payload?.text || '').trim();
      if (!text) {
        return;
      }
      sendRef.current(text);
      for (let i = 1; i < n; i++) {
        window.setTimeout(() => {
          openRef.current();
          window.setTimeout(() => sendRef.current(text), 60);
        }, i * 140);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);
}
