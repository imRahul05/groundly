import { describe, expect, it } from 'vitest';
import { MODEL_CATALOG, MODEL_IDS, estimateCostUsd } from '@groundly/shared';

describe('estimateCostUsd', () => {
  it('prices every model in the catalogue', () => {
    for (const model of MODEL_CATALOG) {
      const cost = estimateCostUsd(model.id, { inputTokens: 1_000, outputTokens: 100 });
      expect(cost, model.id).toBeGreaterThan(0);
    }
  });

  it('charges input and output at the list price', () => {
    expect(
      estimateCostUsd(MODEL_IDS.GOOGLE_HYDROGEN, {
        inputTokens: 1_000_000,
        outputTokens: 1_000_000,
      })
    ).toBeCloseTo(9);
  });

  it('charges cached and cache-written tokens once, at their own price', () => {
    expect(
      estimateCostUsd(MODEL_IDS.ANTHROPIC_SONNET, {
        inputTokens: 10_000,
        cachedInputTokens: 6_000,
        cacheWriteTokens: 3_000,
        outputTokens: 0,
      })
    ).toBeCloseTo((1_000 * 2 + 6_000 * 0.1 + 3_000 * 2.5) / 1_000_000);
  });

  it('returns null rather than zero for an unknown model', () => {
    expect(
      estimateCostUsd('retired-model', { inputTokens: 1_000, outputTokens: 10 })
    ).toBeNull();
  });
});
