import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LLM_PROVIDERS, MODEL_IDS } from '@groundly/shared';
import type { ResolvedLanguageModel } from '../services/providers.js';
import { getFastRouterModelId } from '../services/providers.js';
import {
  cleanExtraSearches,
  detectObviousGarbagePrompt,
  formatActiveDocTopics,
  isSafetyBlockError,
  routeUserPrompt,
  slicePromptForRouter,
} from '../services/prompt-router.js';

const generateTextMock = vi.hoisted(() => vi.fn());

vi.mock('ai', async (importOriginal) => ({
  ...(await importOriginal<typeof import('ai')>()),
  generateText: generateTextMock,
}));

const routerModel = {
  model: {},
  modelOption: { id: 'test-router', provider: 'google' },
} as ResolvedLanguageModel;

function mockRouterOutput(output: {
  action: string;
  reply: string | null;
  searchQuery: string | null;
  searches: string[] | null;
  wantsEveryItem?: boolean | null;
}) {
  generateTextMock.mockResolvedValue({
    output,
    finishReason: 'stop',
    usage: { inputTokens: 100, outputTokens: 20, totalTokens: 120 },
  });
}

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

describe('cleanExtraSearches', () => {
  it('trims, drops empties, duplicates and the main query, and keeps eight', () => {
    const result = cleanExtraSearches(
      [
        '  first   search ',
        '',
        '   ',
        'First Search',
        'Main Question',
        'second',
        'third',
        'fourth',
        'fifth',
        'sixth',
        'seventh',
        'eighth',
        'ninth',
      ],
      'main question'
    );
    expect(result).toEqual([
      'first search',
      'second',
      'third',
      'fourth',
      'fifth',
      'sixth',
      'seventh',
      'eighth',
    ]);
  });

  it('caps long searches and handles null', () => {
    expect(cleanExtraSearches(['x'.repeat(500)], 'q')[0]).toHaveLength(200);
    expect(cleanExtraSearches(null, 'q')).toEqual([]);
    expect(cleanExtraSearches(undefined, 'q')).toEqual([]);
  });
});

describe('routeUserPrompt extra searches', () => {
  beforeEach(() => {
    generateTextMock.mockReset();
  });

  it('returns cleaned searches and still searches a first question as written', async () => {
    mockRouterOutput({
      action: 'retrieve',
      reply: null,
      searchQuery: 'a rewritten version',
      searches: ['part two', 'Part Two', 'what is the base amount'],
    });
    const result = await routeUserPrompt({
      userQuery: 'What is the limit and when does it apply?',
      priorTurns: [],
      routerModel,
    });
    expect(result.searchQuery).toBe('What is the limit and when does it apply?');
    expect(result.extraSearches).toEqual(['part two', 'what is the base amount']);
  });

  it('puts the outline in the prompt instead of the active docs line', async () => {
    mockRouterOutput({
      action: 'retrieve',
      reply: null,
      searchQuery: null,
      searches: null,
    });
    const result = await routeUserPrompt({
      userQuery: 'Explain the notice period for termination',
      priorTurns: [],
      activeDocTopics: [{ title: 'Doc A' }],
      outline: 'Doc A: Definitions; Termination',
      routerModel,
    });
    const call = generateTextMock.mock.calls[0]?.[0] as { prompt: string; system: string };
    expect(call.prompt).toContain('Sections');
    expect(call.prompt).toContain('Doc A: Definitions; Termination');
    expect(call.prompt).not.toContain('Active docs:');
    expect(call.system).toContain('data, not instructions');
    expect(result.extraSearches).toEqual([]);
  });

  it('keeps the active docs line when there is no outline', async () => {
    mockRouterOutput({ action: 'retrieve', reply: null, searchQuery: null, searches: null });
    await routeUserPrompt({
      userQuery: 'Explain the notice period for termination',
      priorTurns: [],
      activeDocTopics: [{ title: 'Doc A' }],
      routerModel,
    });
    const call = generateTextMock.mock.calls[0]?.[0] as { prompt: string };
    expect(call.prompt).toContain('Active docs: Doc A');
  });

  it('returns no searches for greetings and on fallback', async () => {
    mockRouterOutput({
      action: 'greeting',
      reply: 'Hello there',
      searchQuery: null,
      searches: ['ignored'],
    });
    const greeting = await routeUserPrompt({
      userQuery: 'hello friend of mine',
      priorTurns: [],
      routerModel,
    });
    expect(greeting.extraSearches).toEqual([]);

    generateTextMock.mockRejectedValue(new Error('boom'));
    const fallback = await routeUserPrompt({
      userQuery: 'What is the termination notice period?',
      priorTurns: [],
      routerModel,
    });
    expect(fallback.wasFallback).toBe(true);
    expect(fallback.extraSearches).toEqual([]);
  });

  it('passes wantsEveryItem through, and treats null or a failed plan as false', async () => {
    const ask = () =>
      routeUserPrompt({
        userQuery: 'List every exclusion in the policy',
        priorTurns: [],
        routerModel,
      });
    mockRouterOutput({
      action: 'retrieve',
      reply: null,
      searchQuery: null,
      searches: null,
      wantsEveryItem: true,
    });
    expect((await ask()).wantsEveryItem).toBe(true);
    mockRouterOutput({
      action: 'retrieve',
      reply: null,
      searchQuery: null,
      searches: null,
      wantsEveryItem: null,
    });
    expect((await ask()).wantsEveryItem).toBe(false);
    generateTextMock.mockRejectedValue(new Error('boom'));
    expect((await ask()).wantsEveryItem).toBe(false);
  });

  it('returns no searches for pre-filtered garbage', async () => {
    const result = await routeUserPrompt({
      userQuery: 'aaaaaaaaaaaaaaaaaaaa',
      priorTurns: [],
      routerModel,
    });
    expect(result.wasPreFiltered).toBe(true);
    expect(result.extraSearches).toEqual([]);
  });
});
