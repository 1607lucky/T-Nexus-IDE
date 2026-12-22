/** Sidebar collapse persistence: remember the state across reloads and
 * auto-collapse after a day of inactivity. */

const SIDEBAR_COLLAPSED_KEY = 'tnexus-sidebar-collapsed';
const SIDEBAR_LAST_USED_KEY = 'tnexus-sidebar-last-used';
/** Collapse the sidebar automatically after this long without expanding it. */
const SIDEBAR_AUTO_COLLAPSE_MS = 24 * 60 * 60 * 1000;

export function readSidebarCollapsed(): boolean {
  try {
    if (localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1') {
      return true;
    }
    const lastUsed = Number(localStorage.getItem(SIDEBAR_LAST_USED_KEY) ?? '0');
    return lastUsed > 0 && Date.now() - lastUsed > SIDEBAR_AUTO_COLLAPSE_MS;
  } catch {
    return false;
  }
}

export function persistSidebarCollapsed(collapsed: boolean): void {
  try {
    localStorage.setItem(SIDEBAR_COLLAPSED_KEY, collapsed ? '1' : '0');
    if (!collapsed) {
      localStorage.setItem(SIDEBAR_LAST_USED_KEY, String(Date.now()));
    }
  } catch {
    // ignore storage quota errors
  }
}
