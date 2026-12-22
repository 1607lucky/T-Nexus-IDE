import { useCallback, useEffect, useRef, useState } from 'react';
import type { WorkspaceState } from './api';

const INSPECTOR_OPEN_KEY = 'tnexus-inspector-open-by-target';

function targetKeyOf(workspace: WorkspaceState | null): string {
  return workspace?.workspace_file ?? workspace?.primary ?? '__unbound__';
}

function readMap(): Record<string, boolean> {
  try {
    const raw = localStorage.getItem(INSPECTOR_OPEN_KEY);
    return raw ? (JSON.parse(raw) as Record<string, boolean>) : {};
  } catch {
    return {};
  }
}

export function readInspectorOpen(targetKey: string): boolean {
  return readMap()[targetKey] === true;
}

export function persistInspectorOpen(targetKey: string, open: boolean): void {
  try {
    const next = readMap();
    next[targetKey] = open;
    localStorage.setItem(INSPECTOR_OPEN_KEY, JSON.stringify(next));
  } catch {
    // ignore storage quota errors
  }
}

export function useInspectorOpen(
  workspace: WorkspaceState | null
): [boolean, (next: boolean | ((prev: boolean) => boolean)) => void] {
  const key = targetKeyOf(workspace);
  const keyRef = useRef(key);
  keyRef.current = key;
  const [open, setOpenState] = useState<boolean>(() => readInspectorOpen(key));

  useEffect(() => {
    setOpenState(readInspectorOpen(key));
  }, [key]);

  const setOpen = useCallback((next: boolean | ((prev: boolean) => boolean)) => {
    setOpenState((prev) => {
      const resolved = typeof next === 'function' ? next(prev) : next;
      persistInspectorOpen(keyRef.current, resolved);
      return resolved;
    });
  }, []);

  return [open, setOpen];
}
