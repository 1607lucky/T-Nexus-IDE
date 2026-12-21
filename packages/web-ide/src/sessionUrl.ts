export type AppRoute = { kind: 'settings' } | { kind: 'session'; id: string } | { kind: 'home' };

const SESSION_PREFIX = '/s/';

export function readRoute(): AppRoute {
  const path = window.location.pathname;
  if (path === '/settings' || path.startsWith('/settings/')) {
    return { kind: 'settings' };
  }
  const match = new RegExp(`^${SESSION_PREFIX}([^/?#]+)`).exec(path);
  if (match) {
    try {
      return { kind: 'session', id: decodeURIComponent(match[1]) };
    } catch {
      return { kind: 'session', id: match[1] };
    }
  }
  return { kind: 'home' };
}

export function routePath(route: AppRoute): string {
  if (route.kind === 'settings') {
    return '/settings';
  }
  if (route.kind === 'session') {
    return `${SESSION_PREFIX}${encodeURIComponent(route.id)}`;
  }
  return '/';
}

export function writeRoute(route: AppRoute, mode: 'push' | 'replace' = 'replace'): void {
  const next = routePath(route);
  if (window.location.pathname === next) {
    return;
  }
  if (mode === 'push') {
    window.history.pushState({ route }, '', next);
  } else {
    window.history.replaceState({ route }, '', next);
  }
}

export function initialSessionId(): string | null {
  const route = readRoute();
  return route.kind === 'session' ? route.id : null;
}
