export interface FrontendErrorEntry {
  at: string;
  kind: 'error' | 'unhandledrejection';
  message: string;
  source?: string;
  stack?: string;
}

const MAX_ERRORS = 25;
const buffer: FrontendErrorEntry[] = [];
let installed = false;

function pushError(entry: FrontendErrorEntry): void {
  buffer.push(entry);
  if (buffer.length > MAX_ERRORS) {
    buffer.shift();
  }
}

export function installFrontendErrorTracker(): void {
  if (installed || typeof window === 'undefined') {
    return;
  }
  installed = true;

  window.addEventListener('error', (event: ErrorEvent) => {
    pushError({
      at: new Date().toISOString(),
      kind: 'error',
      message: event.message || String(event.error ?? 'Unknown error'),
      source: event.filename ? `${event.filename}:${event.lineno}:${event.colno}` : undefined,
      stack: event.error instanceof Error ? event.error.stack : undefined,
    });
  });

  window.addEventListener('unhandledrejection', (event: PromiseRejectionEvent) => {
    const reason = event.reason;
    pushError({
      at: new Date().toISOString(),
      kind: 'unhandledrejection',
      message: reason instanceof Error ? reason.message : String(reason ?? 'Unhandled rejection'),
      stack: reason instanceof Error ? reason.stack : undefined,
    });
  });
}

export function getFrontendErrors(): FrontendErrorEntry[] {
  return [...buffer];
}
