import { describe, expect, it } from 'vitest';
import { LLM_PROVIDERS, MODEL_IDS } from '@groundly/shared';
import { getFastRouterModelId } from '../services/providers.js';
import {
  detectObviousGarbagePrompt,
  slicePromptForRouter,
} from '../services/prompt-router.js';

describe('Pre-retrieval prompt router helpers', () => {
  it('maps each provider to its cheapest fast model', () => {
    expect(getFastRouterModelId(LLM_PROVIDERS.GOOGLE)).toBe(
      MODEL_IDS.GOOGLE_GEMINI_3_5_LITE
    );
    expect(getFastRouterModelId(LLM_PROVIDERS.ANTHROPIC)).toBe(
      MODEL_IDS.ANTHROPIC_HAIKU
    );
    expect(getFastRouterModelId(LLM_PROVIDERS.OPENAI)).toBe(
      MODEL_IDS.OPENAI_LUNA
    );
  });

  it('catches obvious spam and keyboard mash at 0 tokens while allowing real doc questions', () => {
    expect(detectObviousGarbagePrompt('aaaaaaaaaaaaaaaaaaaa')).not.toBeNull();
    expect(detectObviousGarbagePrompt('!!!!!!??????###$$$')).not.toBeNull();

    const repeatedSpam = Array.from({ length: 120 }, () => 'blah spam garbage line').join('\n');
    expect(detectObviousGarbagePrompt(repeatedSpam)).not.toBeNull();

    expect(
      detectObviousGarbagePrompt(
        'What is the suicide exclusion and HIV coverage clause in this policy?'
      )
    ).toBeNull();
    expect(detectObviousGarbagePrompt('hi')).toBeNull();
  });

  it('hard-slices oversized prompts so router input tokens stay bounded', () => {
    const longPrompt = `${'A'.repeat(200)} ${'policy clause '.repeat(250)} END_TAIL_MARKER`;
    const sliced = slicePromptForRouter(longPrompt);

    expect(sliced.length).toBeLessThan(600);
    expect(sliced).toContain('truncated');
    expect(sliced).toContain('END_TAIL_MARKER');
  });
});
