import { describe, expect, it } from 'vitest';
import {
  clearSessionQueue,
  dequeueForSession,
  editInSession,
  enqueueForSession,
  getSessionQueue,
  moveInSession,
  PromptQueueMap,
  removeFromSession,
} from './usePromptQueue';

describe('usePromptQueue per-session isolation', () => {
  it('never leaks queued prompts from session A into idle session B', () => {
    let map: PromptQueueMap = {};
    map = enqueueForSession(map, 'session-a', {
      text: 'follow-up for A',
      attachments: [],
      mode: 'agent',
    });

    // Switching to idle session B sees an empty queue and dequeues nothing
    expect(getSessionQueue(map, 'session-b')).toEqual([]);
    const fromB = dequeueForSession(map, 'session-b');
    expect(fromB.next).toBeNull();
    expect(fromB.restMap).toBe(map);

    // Returning to session A still has its queued prompt intact
    expect(getSessionQueue(map, 'session-a')).toHaveLength(1);
    const fromA = dequeueForSession(map, 'session-a');
    expect(fromA.next?.text).toBe('follow-up for A');
    expect(getSessionQueue(fromA.restMap, 'session-a')).toEqual([]);
  });

  it('supports editing, reordering, removing, and clearing only the target session', () => {
    let map: PromptQueueMap = {};
    map = enqueueForSession(map, 'session-a', { text: 'first', attachments: [], mode: 'agent' });
    map = enqueueForSession(map, 'session-a', { text: 'second', attachments: [], mode: 'agent' });
    map = enqueueForSession(map, 'session-b', { text: 'b-item', attachments: [], mode: 'agent' });

    map = editInSession(map, 'session-a', 0, 'first-edited');
    map = moveInSession(map, 'session-a', 0, 1);
    expect(getSessionQueue(map, 'session-a').map((q) => q.text)).toEqual([
      'second',
      'first-edited',
    ]);

    map = removeFromSession(map, 'session-a', 0);
    expect(getSessionQueue(map, 'session-a').map((q) => q.text)).toEqual(['first-edited']);

    map = clearSessionQueue(map, 'session-a');
    expect(getSessionQueue(map, 'session-a')).toEqual([]);
    expect(getSessionQueue(map, 'session-b').map((q) => q.text)).toEqual(['b-item']);
  });
});
