type HostPoster = (msg: unknown) => void;

let hostPoster: HostPoster | null = null;

export function setHostPoster(poster: HostPoster): void {
  hostPoster = poster;
}

export function postToHost(type: string, payload?: unknown): void {
  if (type === 'editor/openExternal') {
    const href =
      payload && typeof payload === 'object' && 'filePath' in payload
        ? String((payload as { filePath?: string }).filePath || '')
        : '';
    if (/^https?:\/\//.test(href)) {
      window.open(href, '_blank', 'noopener,noreferrer');
      return;
    }
  }
  hostPoster?.({ type, payload });
}
