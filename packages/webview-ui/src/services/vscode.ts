interface VsCodeApi {
  postMessage: (msg: unknown) => void;
}

declare function acquireVsCodeApi(): VsCodeApi;

type HostPoster = (msg: unknown) => void;

const vscodeApi: VsCodeApi | null =
  typeof acquireVsCodeApi === 'function' ? acquireVsCodeApi() : null;

let hostPoster: HostPoster | null = vscodeApi ? (msg) => vscodeApi.postMessage(msg) : null;

export function isVscodeHost(): boolean {
  return vscodeApi !== null;
}

export function setHostPoster(poster: HostPoster): void {
  hostPoster = poster;
}

export function postToExtension(type: string, payload?: unknown): void {
  if (type === 'editor/openExternal' && !vscodeApi) {
    const href =
      payload && typeof payload === 'object' && 'filePath' in payload
        ? String((payload as { filePath?: string }).filePath || '')
        : '';
    if (/^https?:\/\//.test(href)) {
      window.open(href, '_blank', 'noopener,noreferrer');
    }
    return;
  }
  hostPoster?.({ type, payload });
}
