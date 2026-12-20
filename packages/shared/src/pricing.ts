import { MODEL_IDS, type CatalogModelId } from './models.js';

interface ModelPrice {
  input: number;
  cachedInput: number;
  /** Anthropic and OpenAI charge extra for tokens written to the cache. */
  cacheWrite: number;
  /** Includes thinking tokens. */
  output: number;
}

const TOKENS_PER_PRICE_UNIT = 1_000_000;

/**
 * Provider list prices in USD per million tokens, checked 2026-12-16:
 * ai.google.dev/gemini-api/docs/pricing, platform.claude.com pricing and
 * developers.openai.com/api/docs/pricing. These are the standard rates; the
 * higher long-prompt rates (over 100k tokens on Claude Haiku, 272k on GPT)
 * start far above any prompt Groundly sends.
 *
 * From 2027-01-12 Google bills Gemini 4 cache writes at 1.25x input.
 */
const MODEL_PRICES: Record<CatalogModelId, ModelPrice> = {
  [MODEL_IDS.GOOGLE_CARBON]: { input: 4, cachedInput: 0.2, cacheWrite: 4, output: 20 },
  [MODEL_IDS.GOOGLE_NEON]: { input: 3, cachedInput: 0.15, cacheWrite: 3, output: 15 },
  [MODEL_IDS.GOOGLE_HYDROGEN]: { input: 1.5, cachedInput: 0.075, cacheWrite: 1.5, output: 7.5 },
  [MODEL_IDS.GOOGLE_GEMINI_3_5_LITE]: { input: 0.3, cachedInput: 0.03, cacheWrite: 0.3, output: 2.5 },
  [MODEL_IDS.ANTHROPIC_HAIKU]: { input: 0.1, cachedInput: 0.01, cacheWrite: 0.125, output: 0.5 },
  [MODEL_IDS.ANTHROPIC_SONNET]: { input: 2, cachedInput: 0.1, cacheWrite: 2.5, output: 10 },
  [MODEL_IDS.ANTHROPIC_OPUS]: { input: 4, cachedInput: 0.2, cacheWrite: 5, output: 20 },
  [MODEL_IDS.OPENAI_LUNA]: { input: 0.1, cachedInput: 0.01, cacheWrite: 0.125, output: 0.5 },
  [MODEL_IDS.OPENAI_TERRA]: { input: 1, cachedInput: 0.05, cacheWrite: 1.25, output: 5 },
  [MODEL_IDS.OPENAI_SOL]: { input: 2, cachedInput: 0.1, cacheWrite: 2.5, output: 10 },
};

export interface BilledTokens {
  /** All input tokens, including the cached and cache-written ones. */
  inputTokens: number;
  /** All output tokens, including thinking. */
  outputTokens: number;
  cachedInputTokens?: number;
  cacheWriteTokens?: number;
}

function isPricedModel(modelId: string): modelId is CatalogModelId {
  return Object.hasOwn(MODEL_PRICES, modelId);
}

/**
 * Estimated price of one model call. Returns null for an unknown model, so a
 * missing price never shows up as "free". Models from the extra providers
 * have no list price here: their prices change often and differ per host.
 */
export function estimateCostUsd(
  modelId: string,
  tokens: BilledTokens
): number | null {
  if (!isPricedModel(modelId)) {
    return null;
  }
  const price = MODEL_PRICES[modelId];
  const cached = tokens.cachedInputTokens ?? 0;
  const written = tokens.cacheWriteTokens ?? 0;
  const uncached = Math.max(0, tokens.inputTokens - cached - written);
  return (
    (uncached * price.input +
      cached * price.cachedInput +
      written * price.cacheWrite +
      tokens.outputTokens * price.output) /
    TOKENS_PER_PRICE_UNIT
  );
}
