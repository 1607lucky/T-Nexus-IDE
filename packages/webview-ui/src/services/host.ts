type HostPoster = (msg: unknown) => void;

let hostPoster: HostPoster | null = null;

export function setHostPoster(poster: HostPoster): void {
  hostPoster = poster;
}

export function postToHost(type: string, payload?: unknown): void {
  if (type === 'editor/openExternal' && payload && typeof payload === 'object') {
    const p = payload as { url?: string; filePath?: string };
    const href = String(p.url || p.filePath || '');
    if (/^(https?:\/\/|mailto:)/i.test(href)) {
      window.open(href, '_blank', 'noopener,noreferrer');
      return;
    }
  }
  hostPoster?.({ type, payload });
}
