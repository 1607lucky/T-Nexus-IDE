export type AppRoute =
  | { kind: 'settings' }
  | { kind: 'session'; id: string }
  | { kind: 'project'; path: string }
  | { kind: 'home' };

const SESSION_PREFIX = '/s/';
const PROJECT_PREFIX = '/p/';

export function readRoute(): AppRoute {
  const path = window.location.pathname;
  if (path === '/settings' || path.startsWith('/settings/')) {
    return { kind: 'settings' };
  }
  const sessionMatch = new RegExp(`^${SESSION_PREFIX}([^/?#]+)`).exec(path);
  if (sessionMatch) {
    try {
      return { kind: 'session', id: decodeURIComponent(sessionMatch[1]) };
    } catch {
      return { kind: 'session', id: sessionMatch[1] };
    }
  }
  const projectMatch = new RegExp(`^${PROJECT_PREFIX}([^/?#]+)`).exec(path);
  if (projectMatch) {
    try {
      return { kind: 'project', path: decodeURIComponent(projectMatch[1]) };
    } catch {
      return { kind: 'project', path: projectMatch[1] };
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
  if (route.kind === 'project') {
    return `${PROJECT_PREFIX}${encodeURIComponent(route.path)}`;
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
