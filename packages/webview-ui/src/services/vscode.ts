interface VsCodeApi {
  postMessage: (msg: unknown) => void;
}

declare function acquireVsCodeApi(): VsCodeApi;

const api: VsCodeApi | null = typeof acquireVsCodeApi === 'function' ? acquireVsCodeApi() : null;

export function postToExtension(type: string, payload?: unknown): void {
  api?.postMessage({ type, payload });
}
