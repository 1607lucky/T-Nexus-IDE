/**
 * Lightweight fuzzy matching and scoring for model / option pickers.
 * Supports:
 * 1. Exact prefix & substring matches (highest rank)
 * 2. Separator-insensitive matches (`glm53` -> `glm-5.3-flash`)
 * 3. Multi-token queries (`deepseek flash` -> `DeepSeek-V4-Flash`)
 * 4. Ordered subsequence fuzzy matches (`dsf` -> `DeepSeek-V4-Flash`)
 */

function stripSeparators(text: string): string {
  return text.replace(/[-_./\s]+/g, '');
}

function isWordBoundary(text: string, idx: number): boolean {
  if (idx === 0) {
    return true;
  }
  const prev = text[idx - 1];
  return prev === '-' || prev === '_' || prev === '.' || prev === '/' || prev === ' ';
}

function subsequenceScore(target: string, token: string): number {
  let ti = 0;
  let score = 0;
  let streak = 0;
  for (let i = 0; i < target.length && ti < token.length; i += 1) {
    if (target[i] === token[ti]) {
      streak += 1;
      score += 10 + streak * 4 + (isWordBoundary(target, i) ? 12 : 0);
      ti += 1;
    } else {
      streak = 0;
    }
  }
  if (ti < token.length) {
    return -1;
  }
  return Math.max(1, score - Math.min(20, target.length - token.length));
}

function scoreSingleToken(target: string, token: string): number {
  if (!token) {
    return 1;
  }
  if (target === token) {
    return 1000;
  }
  if (target.startsWith(token)) {
    return 800 - Math.min(100, target.length - token.length);
  }
  const idx = target.indexOf(token);
  if (idx >= 0) {
    const boundaryBonus = isWordBoundary(target, idx) ? 60 : 0;
    return 600 + boundaryBonus - Math.min(100, idx * 2);
  }
  const compactTarget = stripSeparators(target);
  const compactToken = stripSeparators(token);
  if (compactToken && compactTarget.includes(compactToken)) {
    const cIdx = compactTarget.indexOf(compactToken);
    return 450 - Math.min(80, cIdx * 2);
  }
  return subsequenceScore(target, token);
}

export function fuzzyScore(text: string, query: string): number {
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) {
    return 1;
  }
  const target = text.toLowerCase();
  const tokens = trimmed.split(/\s+/).filter(Boolean);
  let total = 0;
  for (const token of tokens) {
    const s = scoreSingleToken(target, token);
    if (s < 0) {
      return -1;
    }
    total += s;
  }
  return total;
}
