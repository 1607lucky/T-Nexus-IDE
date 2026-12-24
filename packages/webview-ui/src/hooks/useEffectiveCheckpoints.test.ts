import { describe, expect, it } from 'vitest';
import type { CheckpointBadge } from '../types';
import {
  applyLiveStats,
  buildStatQueryItems,
  type LiveCheckpointStat,
} from './useEffectiveCheckpoints';

const mk = (
  checkpointId: string,
  filePath: string,
  insertions: number,
  deletions: number
): CheckpointBadge => ({
  checkpointId,
  summary: `Edit ${filePath}`,
  filePath,
  action: 'modify',
  insertions,
  deletions,
});

describe('useEffectiveCheckpoints helpers', () => {
  it('picks the earliest checkpoint per file as baseline query', () => {
    const items = [
      mk('cp-1', 'src/a.ts', 10, 0),
      mk('cp-2', 'src/a.ts', 0, 10),
      mk('cp-3', 'src/b.ts', 4, 2),
    ];
    expect(buildStatQueryItems(items)).toEqual([
      { filePath: 'src/a.ts', checkpointId: 'cp-1' },
      { filePath: 'src/b.ts', checkpointId: 'cp-3' },
    ]);
  });

  it('drops reverted files and replaces cumulative sums with true net diff', () => {
    const items = [
      mk('cp-1', 'src/reverted.ts', 20, 0),
      mk('cp-2', 'src/reverted.ts', 0, 20),
      mk('cp-3', 'src/kept.ts', 15, 0),
      mk('cp-4', 'src/kept.ts', 5, 10),
    ];
    const stats = new Map<string, LiveCheckpointStat>([
      [
        'src/reverted.ts',
        { filePath: 'src/reverted.ts', unchanged: true, insertions: 0, deletions: 0 },
      ],
      [
        'src/kept.ts',
        {
          filePath: 'src/kept.ts',
          unchanged: false,
          insertions: 6,
          deletions: 1,
          action: 'modify',
        },
      ],
    ]);
    const result = applyLiveStats(items, stats);
    expect(result.map((c) => c.filePath)).toEqual(['src/kept.ts', 'src/kept.ts']);
    const totalIns = result.reduce((s, c) => s + (c.insertions ?? 0), 0);
    const totalDel = result.reduce((s, c) => s + (c.deletions ?? 0), 0);
    expect(totalIns).toBe(6);
    expect(totalDel).toBe(1);
  });
});
