const ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz';
const TIME_LEN = 9;
const RAND_LEN = 9;

export type IdPrefix = 'ses' | 'req' | 'msg' | 'att' | 'fbk';

function randomChars(len: number): string {
  const bytes = new Uint8Array(len);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < len; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let out = '';
  for (let i = 0; i < len; i += 1) {
    out += ALPHABET[bytes[i] % ALPHABET.length];
  }
  return out;
}

/** Generates a compact, URL-safe, time-sortable prefixed ID (e.g. `ses_00m9k2x4a7b8c1d2e3`). */
export function createId(prefix: IdPrefix): string {
  const timePart = Date.now().toString(36).padStart(TIME_LEN, '0').slice(-TIME_LEN);
  return `${prefix}_${timePart}${randomChars(RAND_LEN)}`;
}

export const createSessionId = (): string => createId('ses');
export const createRequestId = (): string => createId('req');
export const createMessageId = (): string => createId('msg');
export const createAttachmentId = (): string => createId('att');
export const createFeedbackId = (): string => createId('fbk');

/** Extracts the creation timestamp (ms epoch) from both new `ses_*` and legacy `session-*` IDs. */
export function extractIdTimestamp(id: string): number {
  const modern = /^[a-z]+_([0-9a-z]{9})[0-9a-z]+$/.exec(id);
  if (modern) {
    const parsed = parseInt(modern[1], 36);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  const legacy = /^session-(\d+)$/.exec(id);
  return legacy ? Number(legacy[1]) : 0;
}
