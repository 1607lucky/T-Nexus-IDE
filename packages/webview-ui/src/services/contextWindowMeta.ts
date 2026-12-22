export type ContextWindowSource = 'manual' | 'probed' | 'builtin' | 'default';

export interface ContextWindowMeta {
  tokens: number | null;
  source: ContextWindowSource;
  modelMaxTokens: number;
}

export interface ContextWindowChoice {
  label: string;
  /** `null` means follow the model's maximum context window (default). */
  value: number | null;
  tokens: number;
  isMax?: boolean;
}

let current: ContextWindowMeta = { tokens: null, source: 'default', modelMaxTokens: 128_000 };

export function setContextWindowMeta(
  tokens: number | null,
  source?: string,
  modelMaxTokens?: number | null
): void {
  const normalized: ContextWindowSource =
    source === 'manual' || source === 'probed' || source === 'builtin' ? source : 'default';
  const maxTokens =
    typeof modelMaxTokens === 'number' && modelMaxTokens >= 1_000
      ? modelMaxTokens
      : (tokens ?? current.modelMaxTokens);
  current = { tokens, source: normalized, modelMaxTokens: maxTokens };
}

export function getContextWindowMeta(): ContextWindowMeta {
  return current;
}

export function formatContextWindowSource(source: ContextWindowSource): string {
  switch (source) {
    case 'manual':
      return '手动设置';
    case 'probed':
      return '接口自动识别';
    case 'builtin':
      return '按模型自动识别';
    default:
      return '默认估算';
  }
}

function formatTier(tokens: number): string {
  if (tokens >= 1_000_000) {
    return `${(tokens / 1_000_000).toFixed(tokens % 1_000_000 === 0 ? 0 : 1)}M`;
  }
  return `${Math.round(tokens / 1000)}k`;
}

/**
 * Builds selectable context window tiers up to the active model's maximum.
 * The model's max tier is the default (`value: null`).
 */
export function buildContextWindowChoices(modelMaxTokens: number): ContextWindowChoice[] {
  const max = Math.max(8_000, modelMaxTokens);
  const candidates =
    max >= 500_000
      ? [64_000, 128_000, 200_000, 512_000]
      : max >= 180_000
        ? [32_000, 64_000, 128_000]
        : [32_000, 64_000];
  const tiers: ContextWindowChoice[] = candidates
    .filter((n) => n < max * 0.9)
    .map((n) => ({ label: formatTier(n), value: n, tokens: n }));
  tiers.push({
    label: `${formatTier(max)} 最大`,
    value: null,
    tokens: max,
    isMax: true,
  });
  return tiers;
}
