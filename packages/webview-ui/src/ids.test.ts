import { describe, expect, it } from 'vitest';
import {
  createAttachmentId,
  createMessageId,
  createRequestId,
  createSessionId,
  extractIdTimestamp,
} from './ids';

describe('ids', () => {
  it('generates prefixed URL-safe unique IDs', () => {
    const ids = new Set(Array.from({ length: 100 }, () => createSessionId()));
    expect(ids.size).toBe(100);
    for (const id of ids) {
      expect(id).toMatch(/^ses_[0-9a-z]{18}$/);
    }
    expect(createRequestId()).toMatch(/^req_[0-9a-z]{18}$/);
    expect(createMessageId()).toMatch(/^msg_[0-9a-z]{18}$/);
    expect(createAttachmentId()).toMatch(/^att_[0-9a-z]{18}$/);
  });

  it('extracts timestamps from both modern and legacy session IDs', () => {
    const before = Date.now();
    const id = createSessionId();
    const after = Date.now();
    const ts = extractIdTimestamp(id);
    expect(ts).toBeGreaterThanOrEqual(before);
    expect(ts).toBeLessThanOrEqual(after);
    expect(extractIdTimestamp('session-1766380612345')).toBe(1766380612345);
    expect(extractIdTimestamp('unknown')).toBe(0);
  });
});
