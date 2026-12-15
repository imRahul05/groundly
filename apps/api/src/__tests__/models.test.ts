import { describe, expect, it } from 'vitest';
import {
  DEFAULT_CHAT_MODEL_ID,
  LLM_PROVIDERS,
  MODEL_CATALOG,
  MODEL_IDS,
  PROVIDER_GROUPS,
  REASONING_EFFORTS,
  getModelById,
  resolveSupportedReasoningEffort,
} from '@groundly/shared';

describe('Centralized Model Registry', () => {
  it('registers all 10 configured models grouped across Google, Anthropic, and OpenAI', () => {
    expect(MODEL_CATALOG).toHaveLength(10);
    expect(PROVIDER_GROUPS.map((g) => g.provider)).toEqual([
      LLM_PROVIDERS.GOOGLE,
      LLM_PROVIDERS.ANTHROPIC,
      LLM_PROVIDERS.OPENAI,
    ]);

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
