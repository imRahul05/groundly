import { describe, expect, it } from 'vitest';
import { LLM_PROVIDERS, MODEL_IDS } from '@groundly/shared';
import { getFastRouterModelId } from '../services/providers.js';
import {
  detectObviousGarbagePrompt,
  formatActiveDocTopics,
  isSafetyBlockError,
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

  it('detects provider safety blocks without misclassifying normal network errors', () => {
    expect(
      isSafetyBlockError(new Error('Response blocked due to SAFETY: PROHIBITED_CONTENT'))
    ).toBe(true);
    expect(isSafetyBlockError(new Error('content_filter triggered'))).toBe(true);
    expect(isSafetyBlockError(new Error('Request timed out (ETIMEDOUT)'))).toBe(
      false
    );
    expect(isSafetyBlockError(null)).toBe(false);
  });

  it('formats active document topics compactly within budget', () => {
    expect(formatActiveDocTopics([])).toBe('none uploaded yet');
    const formatted = formatActiveDocTopics([
      {
        title: 'PolicyWordings_myOptimaSecure-76673175551',
        summary:
          'HDFC ERGO health insurance policy wording covering hospitalization, deductibles, exclusions, and waiting periods.',
      },
      {
        title: 'Employee_Handbook_2026',
        summary: 'Company leave, benefits, and workplace conduct policies.',
      },
    ]);
    expect(formatted).toContain('PolicyWordings_myOptimaSecure');
    expect(formatted.length).toBeLessThanOrEqual(221);
  });
});
