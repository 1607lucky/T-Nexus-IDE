import type { OpenChatTab, SavedSessionSummary } from '@chat/types';
import type { WorkspaceTarget } from './api';

export type SessionFilter = 'all' | 'busy' | 'approval' | 'pinned';

export interface UnifiedSession {
  id: string;
  title: string;
  targetPath: string;
  targetName: string;
  targetKind: 'project' | 'workspace';
  busy?: boolean;
  unread?: boolean;
  pendingApproval?: boolean;
  pinned?: boolean;
  createdAt: number;
  isOpenTab: boolean;
}

export interface SessionGroup {
  key: string;
  name: string;
  path: string;
  kind: 'project' | 'workspace';
  target?: WorkspaceTarget;
  items: UnifiedSession[];
}

export function buildGroups(
  targets: WorkspaceTarget[],
  tabs: OpenChatTab[],
  sessions: SavedSessionSummary[],
  rawQuery: string,
  filter: SessionFilter = 'all'
): SessionGroup[] {
  const needle = rawQuery.trim().toLowerCase();
  const merged = new Map<string, UnifiedSession>();

  for (const s of sessions) {
    const tPath = s.target?.path ?? '';
    const tKind = inferKind(tPath, s.target?.kind);
    merged.set(s.id, {
      id: s.id,
      title: s.title,
      targetPath: tPath,
      targetName: s.target?.name ?? '未绑定项目',
      targetKind: tKind,
      pinned: s.pinned,
      createdAt: sessionTimestamp(s.id) || s.updatedAt,
      isOpenTab: false,
    });
  }
  for (const t of tabs) {
    const prev = merged.get(t.id);
    const pendingApproval = t.messages.some((m) => m.approvals?.some((a) => !a.decision));
    const tPath = t.target?.path ?? prev?.targetPath ?? '';
    const tKind = inferKind(tPath, t.target?.kind ?? prev?.targetKind);
    merged.set(t.id, {
      id: t.id,
      title: t.title || prev?.title || '新对话',
      targetPath: tPath,
      targetName: t.target?.name ?? prev?.targetName ?? '未绑定项目',
      targetKind: tKind,
      busy: t.busy,
      unread: t.unread,
      pendingApproval,
      pinned: prev?.pinned,
      createdAt: prev?.createdAt ?? sessionTimestamp(t.id),
      isOpenTab: true,
    });
  }

  const groupMap = new Map<string, SessionGroup>();
  for (const target of targets) {
    const kind = inferKind(target.path, target.kind);
    groupMap.set(target.path, {
      key: target.path,
      name: target.name,
      path: target.path,
      kind,
      target: { ...target, kind },
      items: [],
    });
  }

  for (const item of merged.values()) {
    if (!matchesFilter(item, filter)) {
      continue;
    }
    const matches =
      !needle ||
      item.title.toLowerCase().includes(needle) ||
      item.targetName.toLowerCase().includes(needle);
    if (!matches) {
      continue;
    }
    const key = item.targetPath || '__unbound__';
    let group = groupMap.get(key);
    if (!group) {
      group = {
        key,
        name: item.targetName,
        path: item.targetPath,
        kind: item.targetKind,
        items: [],
      };
      groupMap.set(key, group);
    }
    group.items.push(item);
  }

  const out: SessionGroup[] = [];
  for (const group of groupMap.values()) {
    if (
      (needle || filter !== 'all') &&
      group.items.length === 0 &&
      !(needle && filter === 'all' && group.name.toLowerCase().includes(needle))
    ) {
      continue;
    }
    group.items.sort(
      (a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || b.createdAt - a.createdAt
    );
    out.push(group);
  }
  return out;
}

function matchesFilter(item: UnifiedSession, filter: SessionFilter): boolean {
  if (filter === 'busy') {
    return Boolean(item.busy);
  }
  if (filter === 'approval') {
    return Boolean(item.pendingApproval);
  }
  if (filter === 'pinned') {
    return Boolean(item.pinned);
  }
  return true;
}

function inferKind(path: string, fallback?: 'project' | 'workspace'): 'project' | 'workspace' {
  if (path.toLowerCase().endsWith('.code-workspace')) {
    return 'workspace';
  }
  return fallback ?? 'project';
}

function sessionTimestamp(id: string): number {
  const match = /^session-(\d+)$/.exec(id);
  return match ? Number(match[1]) : 0;
}
