import { describe, expect, it } from 'vitest';
import { fuzzyScore } from './fuzzyMatch';

describe('fuzzyScore', () => {
  it('matches separator-insensitive and multi-token queries', () => {
    expect(fuzzyScore('glm-5.3-flash', 'glm53')).toBeGreaterThan(0);
    expect(fuzzyScore('DeepSeek-V4-Flash-Official', 'deepseek flash')).toBeGreaterThan(0);
    expect(fuzzyScore('DeepSeek-V4-Flash-Official', 'ds4f')).toBeGreaterThan(0);
    expect(fuzzyScore('claude-3-7-sonnet-latest', 'c37s')).toBeGreaterThan(0);
  });

  it('rejects non-matching queries', () => {
    expect(fuzzyScore('glm-5.3-flash', 'gpt4')).toBeLessThan(0);
    expect(fuzzyScore('DeepSeek-V4-Flash', 'deepseek pro')).toBeLessThan(0);
  });

  it('ranks prefix and tighter matches above loose subsequence matches', () => {
    const exact = fuzzyScore('deepseek-chat', 'deepseek');
    const loose = fuzzyScore('my-deep-search-ek-model', 'deepseek');
    expect(exact).toBeGreaterThan(loose);
  });
});
