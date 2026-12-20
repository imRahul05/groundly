import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_CHAT_MODEL_ID,
  FAST_ORIENTATION_MODEL_IDS,
  FREE_TIER_MODEL_IDS,
  LLM_PROVIDERS,
  MODEL_CATALOG,
  MODEL_IDS,
  PROVIDER_GROUPS,
  REASONING_EFFORTS,
  getModelById,
  resolveSupportedReasoningEffort,
} from '@groundly/shared';

const resolveProviderKey = vi.hoisted(() => vi.fn());
vi.mock('../services/vault.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/vault.js')>()),
  resolveProviderKey,
}));
const { resolveLanguageModel } = await import('../services/providers.js');

describe('free tier models', () => {
  const resolve = (modelId: string) =>
    resolveLanguageModel('user', modelId, REASONING_EFFORTS.LOW);

  it('allows only the free models on the shared key', async () => {
    resolveProviderKey.mockResolvedValue({ apiKey: 'shared', source: 'demo' });
    for (const model of MODEL_CATALOG) {
      if (FREE_TIER_MODEL_IDS.includes(model.id)) {
        expect((await resolve(model.id)).keySource).toBe('demo');
      } else {
        await expect(resolve(model.id)).rejects.toThrow(/needs your own API key/);
      }
    }
    expect([...FREE_TIER_MODEL_IDS].sort()).toEqual(
      [
        MODEL_IDS.GOOGLE_GEMINI_3_5_LITE,
        MODEL_IDS.GOOGLE_HYDROGEN,
        'nvidia:nvidia/nemotron-3.5-super-vl-120b-a12b',
        'nvidia:nvidia/nemotron-3.5-bolt-e4b',
        'nvidia:nvidia/nemotron-3.5-lightning-30b-a3b',
        'openrouter:nvidia/nemotron-3-super-120b-a12b:free',
      ].sort()
    );
  });

  it('allows every model on a personal key', async () => {
    for (const source of ['vault', 'session']) {
      resolveProviderKey.mockResolvedValue({ apiKey: 'own', source });
      for (const model of MODEL_CATALOG) {
        expect((await resolve(model.id)).keySource).toBe(source);
      }
    }
  });

  it('keeps the default and the first helper model free', () => {
    expect(FREE_TIER_MODEL_IDS).toContain(DEFAULT_CHAT_MODEL_ID);
    expect(FREE_TIER_MODEL_IDS).toContain(FAST_ORIENTATION_MODEL_IDS[0]);
  });
});

describe('Centralized Model Registry', () => {
  it('registers all 10 configured models grouped across Google, Anthropic, and OpenAI', () => {
    expect(MODEL_CATALOG).toHaveLength(10);
    expect(PROVIDER_GROUPS.slice(0, 3).map((g) => g.provider)).toEqual([
      LLM_PROVIDERS.GOOGLE,
      LLM_PROVIDERS.ANTHROPIC,
      LLM_PROVIDERS.OPENAI,
    ]);
    expect(PROVIDER_GROUPS.slice(0, 3).every((g) => g.category === 'built-in')).toBe(true);

    const ids = new Set(MODEL_CATALOG.map((m) => m.id));
    expect(ids.has(MODEL_IDS.GOOGLE_NEON)).toBe(true);
    expect(ids.has(MODEL_IDS.GOOGLE_HYDROGEN)).toBe(true);
    expect(ids.has(MODEL_IDS.GOOGLE_GEMINI_3_5_LITE)).toBe(true);
    expect(ids.has(MODEL_IDS.ANTHROPIC_HAIKU)).toBe(true);
    expect(ids.has(MODEL_IDS.ANTHROPIC_SONNET)).toBe(true);
    expect(ids.has(MODEL_IDS.ANTHROPIC_OPUS)).toBe(true);
    expect(ids.has(MODEL_IDS.OPENAI_LUNA)).toBe(true);
    expect(ids.has(MODEL_IDS.OPENAI_TERRA)).toBe(true);
    expect(ids.has(MODEL_IDS.OPENAI_SOL)).toBe(true);
  });

  it('falls back to the default model for unknown IDs', () => {
    const fallback = getModelById('non-existent-model-id');
    expect(fallback.id).toBe(DEFAULT_CHAT_MODEL_ID);
  });

  it('clamps unsupported reasoning levels safely per model capability', () => {
    const opus = getModelById(MODEL_IDS.ANTHROPIC_OPUS);
    expect(
      resolveSupportedReasoningEffort(opus, REASONING_EFFORTS.OFF)
    ).toBe(REASONING_EFFORTS.LOW);
    expect(
      resolveSupportedReasoningEffort(opus, REASONING_EFFORTS.MAX)
    ).toBe(REASONING_EFFORTS.MAX);

    const flashLite = getModelById(MODEL_IDS.GOOGLE_GEMINI_3_5_LITE);
    expect(
      resolveSupportedReasoningEffort(flashLite, REASONING_EFFORTS.MAX)
    ).toBe(REASONING_EFFORTS.HIGH);

    const sol = getModelById(MODEL_IDS.OPENAI_SOL);
    expect(
      resolveSupportedReasoningEffort(sol, REASONING_EFFORTS.OFF)
    ).toBe(REASONING_EFFORTS.LOW);
  });
});
