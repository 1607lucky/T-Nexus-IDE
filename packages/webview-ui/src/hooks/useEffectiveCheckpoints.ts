import { useEffect, useMemo, useRef, useState } from 'react';
import { postToHost } from '../services/host';
import type { CheckpointBadge } from '../types';

export interface LiveCheckpointStat {
  filePath: string;
  unchanged: boolean;
  insertions: number;
  deletions: number;
  action?: string;
}

interface StatQueryItem {
  filePath: string;
  checkpointId: string;
}

/**
 * Extracts one query per unique modified file using its earliest checkpoint
 * as the pre-edit baseline.
 */
export function buildStatQueryItems(items: CheckpointBadge[]): StatQueryItem[] {
  const seen = new Set<string>();
  const out: StatQueryItem[] = [];
  for (const cp of items) {
    if (!cp.filePath || seen.has(cp.filePath)) {
      continue;
    }
    seen.add(cp.filePath);
    out.push({ filePath: cp.filePath, checkpointId: cp.checkpointId });
  }
  return out;
}

/**
 * Applies live on-disk net diff stats onto session checkpoint badges:
 * - Drops files whose current disk state matches the pre-edit baseline
 *   (e.g. reverted by the agent via git/edit tools or by the user).
 * - Replaces naive per-edit cumulative `+ins/-del` with the true net diff
 *   placed on each file's earliest badge (zeroing subsequent badges for that
 *   file so downstream sums match the true net diff).
 */
export function applyLiveStats(
  items: CheckpointBadge[],
  statsByPath: ReadonlyMap<string, LiveCheckpointStat>
): CheckpointBadge[] {
  if (statsByPath.size === 0) {
    return items;
  }
  const applied = new Set<string>();
  const out: CheckpointBadge[] = [];
  for (const cp of items) {
    if (!cp.filePath) {
      out.push(cp);
      continue;
    }
    const stat = statsByPath.get(cp.filePath);
    if (!stat) {
      out.push(cp);
      continue;
    }
    if (stat.unchanged) {
      continue;
    }
    if (!applied.has(cp.filePath)) {
      applied.add(cp.filePath);
      out.push({
        ...cp,
        action: stat.action ?? cp.action,
        insertions: stat.insertions,
        deletions: stat.deletions,
      });
    } else {
      out.push({
        ...cp,
        action: stat.action ?? cp.action,
        insertions: 0,
        deletions: 0,
      });
    }
  }
  return out;
}

export function useEffectiveCheckpoints(
  rawItems: CheckpointBadge[],
  busy: boolean,
  targetPath?: string
): CheckpointBadge[] {
  const [statsByPath, setStatsByPath] = useState<Map<string, LiveCheckpointStat>>(() => new Map());
  const reqSeqRef = useRef(0);
  const latestReqIdRef = useRef('');
  const prevBusyRef = useRef(busy);
  const [refreshTick, setRefreshTick] = useState(0);

  const queryItems = useMemo(() => buildStatQueryItems(rawItems), [rawItems]);
  const signature = useMemo(
    () =>
      `${targetPath ?? ''}|${rawItems.length}|${queryItems
        .map((q) => `${q.filePath}:${q.checkpointId}`)
        .join(',')}`,
    [queryItems, rawItems.length, targetPath]
  );

  useEffect(() => {
    if (prevBusyRef.current && !busy && queryItems.length > 0) {
      setRefreshTick((t) => t + 1);
    }
    prevBusyRef.current = busy;
  }, [busy, queryItems.length]);

  useEffect(() => {
    if (queryItems.length === 0) {
      return;
    }
    const onFocus = () => setRefreshTick((t) => t + 1);
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [queryItems.length]);

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const data = event.data as
        | {
            type?: string;
            payload?: { requestId?: string; stats?: LiveCheckpointStat[] };
          }
        | undefined;
      if (data?.type !== 'checkpoint/statsResult') {
        return;
      }
      const payload = data.payload;
      if (!payload || payload.requestId !== latestReqIdRef.current) {
        return;
      }
      const next = new Map<string, LiveCheckpointStat>();
      for (const stat of payload.stats ?? []) {
        if (stat.filePath) {
          next.set(stat.filePath, stat);
        }
      }
      setStatsByPath(next);
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  useEffect(() => {
    if (queryItems.length === 0) {
      setStatsByPath((prev) => (prev.size === 0 ? prev : new Map()));
      return;
    }
    const timer = window.setTimeout(() => {
      const requestId = `cp-stats-${++reqSeqRef.current}`;
      latestReqIdRef.current = requestId;
      postToHost('checkpoint/stats', {
        requestId,
        targetPath,
        items: queryItems,
      });
    }, 120);
    return () => window.clearTimeout(timer);
  }, [signature, refreshTick, queryItems, targetPath]);

  return useMemo(() => applyLiveStats(rawItems, statsByPath), [rawItems, statsByPath]);
}
