type HostPoster = (msg: unknown) => void;

let hostPoster: HostPoster | null = null;
let activeTargetPath: string | null = null;

const WORKSPACE_SCOPED_TYPES = new Set([
  'commands/list',
  'context/listFiles',
  'context/report',
  'index/build',
  'index/status',
  'checkpoint/restore',
  'checkpoint/diff',
  'editor/openFile',
  'editor/readImage',
]);

export function setHostPoster(poster: HostPoster): void {
  hostPoster = poster;
}

export function setActiveTargetPath(targetPath: string | null): void {
  activeTargetPath = targetPath;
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
  let nextPayload = payload;
  if (activeTargetPath !== null && WORKSPACE_SCOPED_TYPES.has(type)) {
    if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
      const obj = payload as Record<string, unknown>;
      if (!('targetPath' in obj)) {
        nextPayload = { ...obj, targetPath: activeTargetPath };
      }
    } else if (payload === undefined) {
      nextPayload = { targetPath: activeTargetPath };
    }
  }
  hostPoster?.({ type, payload: nextPayload });
}
