import { describe, expect, it, vi } from 'vitest';
import { MockLanguageModelV4 } from 'ai/test';
import { z } from 'zod';
import { LLM_PROVIDERS, MODEL_IDS, REASONING_EFFORTS } from '@groundly/shared';
import { buildGroundedMessages } from '../services/prompt-builder.js';
import { TOOK_TOO_LONG_MESSAGE, createAiSdkAnswerer, createAiSdkHelper } from '../langgraph/models.js';
import { isSafetyBlockError } from '../langgraph/safety.js';
import { assessSchema, claimCheckSchema, planSchema } from '../langgraph/schemas.js';
import { lookOutputSchema, workerOutputSchema } from '../langgraph/eachdoc/schemas.js';

const resolveProviderKey = vi.hoisted(() => vi.fn());
vi.mock('../services/vault.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/vault.js')>()),
  resolveProviderKey,
}));
const { resolveLanguageModel } = await import('../services/providers.js');

const CASES = [
  { provider: LLM_PROVIDERS.GOOGLE, modelId: MODEL_IDS.GOOGLE_HYDROGEN, helperReasoning: 'minimal' },
  { provider: LLM_PROVIDERS.ANTHROPIC, modelId: MODEL_IDS.ANTHROPIC_SONNET, helperReasoning: 'none' },
  { provider: LLM_PROVIDERS.OPENAI, modelId: MODEL_IDS.OPENAI_TERRA, helperReasoning: 'none' },
] as const;

const USAGE = {
  inputTokens: { total: 1000, noCache: 300, cacheRead: 600, cacheWrite: 100 },
  outputTokens: { total: 80, text: 50, reasoning: 30 },
};

const streamOf = (chunks: object[]) => ({
  stream: new ReadableStream({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(chunk);
      }
      controller.close();
    },
  }),
});

async function resolved(modelId: string, source: 'demo' | 'session', model: MockLanguageModelV4) {
  resolveProviderKey.mockResolvedValue({ apiKey: 'k', source });
  const real = await resolveLanguageModel('user', modelId, REASONING_EFFORTS.LOW).catch(() =>
    resolveLanguageModel('user', modelId, REASONING_EFFORTS.LOW)
  );
  return { ...real, model };
}

describe.each(CASES)('AI SDK models on $provider', ({ provider, modelId, helperReasoning }) => {
  it('streams text and reasoning, and reports finish reason and usage', async () => {
    const mock = new MockLanguageModelV4({
      doStream: async () =>
        streamOf([
          { type: 'stream-start', warnings: [] },
          { type: 'reasoning-start', id: 'r' },
          { type: 'reasoning-delta', id: 'r', delta: 'thinking ' },
          { type: 'reasoning-end', id: 'r' },
          { type: 'text-start', id: 't' },
          { type: 'text-delta', id: 't', delta: 'Fee ' },
          { type: 'text-delta', id: 't', delta: 'is $5 [1].' },
          { type: 'text-end', id: 't' },
          { type: 'finish', finishReason: { unified: 'length', raw: 'max' }, usage: USAGE },
        ]),
    });
    const model = createAiSdkAnswerer(await resolved(modelId, 'session', mock));
    const text: string[] = [];
    const thoughts: string[] = [];
    const result = await model.generate({
      system: 'system',
      messages: buildGroundedMessages({
        history: { turns: [], skippedCount: 0 },
        contextBlock: 'ctx',
        isFullContext: true,
        userQuery: 'What is the fee?',
      }),
      cacheScope: 'conversation-1',
      signal: new AbortController().signal,
      onText: (d) => text.push(d),
      onReasoning: (d) => thoughts.push(d),
    });
    expect(text.join('')).toBe('Fee is $5 [1].');
    expect(thoughts.join('')).toBe('thinking ');
    expect(result.finishReason).toBe('length');
    expect(result.usage).toMatchObject({
      inputTokens: 1000,
      outputTokens: 80,
      reasoningTokens: 30,
      cachedInputTokens: 600,
      cacheWriteTokens: 100,
    });
    const call = mock.doStreamCalls[0];
    expect(call?.reasoning).toBeDefined();
    if (provider === LLM_PROVIDERS.OPENAI) {
      expect(JSON.stringify(call?.providerOptions)).toContain('promptCacheKey');
    }
    if (provider === LLM_PROVIDERS.ANTHROPIC) {
      expect(JSON.stringify(call?.prompt)).toContain('cacheControl');
    }
  });

  it('asks for structured output at the helper reasoning level and counts usage', async () => {
    const mock = new MockLanguageModelV4({
      doGenerate: async () => ({
        content: [{ type: 'text', text: JSON.stringify({ unsupported: [2] }) }],
        finishReason: { unified: 'stop', raw: 'stop' },
        usage: USAGE,
        warnings: [],
      }),
    });
    const helper = createAiSdkHelper(await resolved(modelId, 'session', mock));
    const out = await helper.callStructured({
      name: 'check',
      schema: claimCheckSchema,
      system: 's',
      prompt: 'p',
      signal: new AbortController().signal,
    });
    expect(out.data).toEqual({ unsupported: [2] });
    expect(out.usage.cachedInputTokens).toBe(600);
    expect(out.usage.reasoningTokens).toBe(30);
    expect(mock.doGenerateCalls[0]?.responseFormat?.type).toBe('json');
    expect(mock.doGenerateCalls[0]?.reasoning).toBe(helperReasoning);
  });

  it('returns no data, but still the usage, when the output does not match the schema', async () => {
    const mock = new MockLanguageModelV4({
      doGenerate: async () => ({
        content: [{ type: 'text', text: '{"unsupported":"none"}' }],
        finishReason: { unified: 'stop', raw: 'stop' },
        usage: USAGE,
        warnings: [],
      }),
    });
    const helper = createAiSdkHelper(await resolved(modelId, 'session', mock));
    const out = await helper.callStructured({
      name: 'check',
      schema: claimCheckSchema,
      system: 's',
      prompt: 'p',
      signal: new AbortController().signal,
    });
    expect(out.data).toBeNull();
    expect(out.usage.inputTokens).toBe(1000);
  });
});

/** The common subset OpenAI strict mode, Anthropic and Gemini all accept. */
const ALLOWED_KEYWORDS = new Set([
  'type', 'properties', 'required', 'additionalProperties', 'items', 'enum', 'description', 'anyOf', '$schema',
]);

function problems(node: unknown, path: string): string[] {
  if (Array.isArray(node)) {
    return node.flatMap((item, i) => problems(item, `${path}[${i}]`));
  }
  if (typeof node !== 'object' || node === null) {
    return [];
  }
  const entries = Object.entries(node);
  const found: string[] = [];
  const hasProperties = entries.some(([k]) => k === 'properties');
  for (const [key, value] of entries) {
    if (hasProperties || key !== 'properties') {
      if (!ALLOWED_KEYWORDS.has(key) && !(path.endsWith('.properties') || path.endsWith('properties'))) {
        found.push(`${path}.${key}`);
      }
    }
    if (key === 'properties' && typeof value === 'object' && value !== null) {
      for (const [name, sub] of Object.entries(value)) {
        found.push(...problems(sub, `${path}.properties.${name}`));
      }
    } else {
      found.push(...problems(value, `${path}.${key}`));
    }
  }
  const props = (node as { properties?: Record<string, unknown>; required?: string[] }).properties;
  if (props) {
    const required = (node as { required?: string[] }).required ?? [];
    for (const name of Object.keys(props)) {
      if (!required.includes(name)) {
        found.push(`${path}.${name} is optional`);
      }
    }
    if ((node as { additionalProperties?: unknown }).additionalProperties !== false) {
      found.push(`${path} allows extra properties`);
    }
  }
  return found;
}

describe('structured schemas', () => {
  it.each([
    ['plan', planSchema],
    ['assess', assessSchema],
    ['claim check', claimCheckSchema],
    ['worker', workerOutputSchema],
    ['second look', lookOutputSchema],
  ])('%s stays inside what every provider accepts', (_name, schema) => {
    expect(problems(z.toJSONSchema(schema), '#')).toEqual([]);
  });
});

describe('safety blocks', () => {
  it('detects a provider safety block without mistaking a network error for one', () => {
    expect(isSafetyBlockError(new Error('Response blocked due to SAFETY: PROHIBITED_CONTENT'))).toBe(true);
    expect(isSafetyBlockError(new Error('content_filter triggered'))).toBe(true);
    expect(isSafetyBlockError(new Error('Request timed out (ETIMEDOUT)'))).toBe(false);
    expect(isSafetyBlockError(null)).toBe(false);
  });

  it('marks a content-filter finish and a safety error as blocked', async () => {
    const filtered = new MockLanguageModelV4({
      doGenerate: async () => ({
        content: [],
        finishReason: { unified: 'content-filter', raw: 'SAFETY' },
        usage: USAGE,
        warnings: [],
      }),
    });
    const call = {
      name: 'plan',
      schema: claimCheckSchema,
      system: 's',
      prompt: 'p',
      signal: new AbortController().signal,
    };
    const a = await createAiSdkHelper(await resolved(MODEL_IDS.GOOGLE_HYDROGEN, 'session', filtered)).callStructured(call);
    expect(a.blocked).toBe(true);
    expect(a.data).toBeNull();

    const throwing = new MockLanguageModelV4({
      doGenerate: async () => {
        throw new Error('Response blocked due to SAFETY');
      },
    });
    const b = await createAiSdkHelper(await resolved(MODEL_IDS.GOOGLE_HYDROGEN, 'session', throwing)).callStructured(call);
    expect(b.blocked).toBe(true);
  });
});

describe('answer streams that end without finishing', () => {
  const answer = async (stream: () => ReturnType<typeof streamOf>, signal: AbortSignal, onText: (d: string) => void) => {
    const mock = new MockLanguageModelV4({ doStream: async () => stream() });
    const model = createAiSdkAnswerer(await resolved(MODEL_IDS.GOOGLE_HYDROGEN, 'session', mock));
    return model.generate({
      system: 's',
      messages: [{ role: 'user', content: 'q' }],
      cacheScope: 'c',
      signal,
      onText,
    });
  };
  const openStream = (chunks: object[]) => () => ({
    stream: new ReadableStream({
      start(controller) {
        for (const chunk of chunks) {
          controller.enqueue(chunk);
        }
        // Never closed: the model has stalled.
      },
    }),
  });
  const start = [
    { type: 'stream-start', warnings: [] },
    { type: 'text-start', id: 't' },
    { type: 'text-delta', id: 't', delta: 'Half an ans' },
  ];

  it('throws a clear error when our time limit fires, and never returns the cut text as an answer', async () => {
    const seen: string[] = [];
    await expect(
      answer(openStream(start), AbortSignal.timeout(50), (d) => seen.push(d))
    ).rejects.toThrow(TOOK_TOO_LONG_MESSAGE);
    expect(seen.join('')).toBe('Half an ans');
  });

  it('throws the same error when the stream closes without a finish', async () => {
    const closed = () =>
      streamOf([...start, { type: 'text-end', id: 't' }]);
    await expect(answer(closed, new AbortController().signal, () => undefined)).rejects.toThrow(
      TOOK_TOO_LONG_MESSAGE
    );
  });

  it('keeps the streamed text and rethrows the stop when the user presses stop', async () => {
    const controller = new AbortController();
    const seen: string[] = [];
    const pending = answer(openStream(start), controller.signal, (d) => {
      seen.push(d);
      controller.abort();
    });
    await expect(pending).rejects.not.toThrow(TOOK_TOO_LONG_MESSAGE);
    expect(seen.join('')).toBe('Half an ans');
  });
});
