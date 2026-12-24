import { describe, expect, it, vi } from 'vitest';
import { CONFIDENCE_LEVELS, getModelById, type CitationItem } from '@groundly/shared';

const inserted: Array<Record<string, unknown>> = [];
const keyState = { source: 'session' };
/** Each transaction the engine opens, in order. */
const transactions: Array<{ id: number }> = [];

vi.mock('../db/client.js', () => ({
  withTenantDb: vi.fn(async (_userId: string, fn: (tx: unknown) => unknown) => {
    const tx = {
      id: transactions.length + 1,
      insert: () => ({
        values: async (row: Record<string, unknown>) => {
          inserted.push(row);
        },
      }),
    };
    transactions.push(tx);
    return fn(tx);
  }),
}));
vi.mock('../services/demo-quota.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/demo-quota.js')>();
  return {
    assertDemoChatAllowedFor: actual.assertDemoChatAllowedFor,
    estimateDemoReservation: vi.fn(() => 1_000),
    getRemainingDemoTokens: vi.fn(async () => 50_000),
    reserveDemoTokens: vi.fn(),
    settleDemoTokens: vi.fn(async () => undefined),
    settleDemoTokensIn: vi.fn(async () => undefined),
  };
});
vi.mock('../services/providers.js', () => {
  class FreeTierModelError extends Error {}
  const modelOption = { id: 'gemini-4-hydrogen', label: 'Gemini', provider: 'google', contextWindow: 1_000_000 };
  return {
    FreeTierModelError,
    resolveLanguageModel: vi.fn(async () => ({ modelOption, keySource: keyState.source, reasoning: 'off' })),
    resolveFastRouterModel: vi.fn(async () => ({ modelOption, keySource: 'session', reasoning: 'off' })),
  };
});
vi.mock('../langgraph/turn.js', () => ({ runLangGraphTurn: vi.fn() }));
vi.mock('../answer/agentic-turn.js', () => ({ runAgenticToolTurn: vi.fn() }));
vi.mock('../langgraph/models.js', () => ({
  createAiSdkAnswerer: () => ({
    generate: async () => ({
      text: 'A red car.',
      reasoning: null,
      usage: { inputTokens: 1, outputTokens: 1, reasoningTokens: 0, totalTokens: 2 },
    }),
  }),
}));

const { answerQuestion } = await import('../answer/engine.js');
const { createUIStreamSink } = await import('../answer/ui-stream-sink.js');
const { runLangGraphTurn } = await import('../langgraph/turn.js');
const { runAgenticToolTurn } = await import('../answer/agentic-turn.js');
const { reserveDemoTokens, settleDemoTokens, settleDemoTokensIn } = await import(
  '../services/demo-quota.js'
);
const { encryptApiKey, resolveProviderKey } = await import('../services/vault.js');
type AnswerSink = import('../answer/sink.js').AnswerSink;

/** A sink that writes each call down as [method, ...args]. */
function recordingSink(): { sink: AnswerSink; calls: unknown[][] } {
  const calls: unknown[][] = [];
  const record =
    (name: string) =>
    (...args: unknown[]) => {
      calls.push([name, ...args]);
    };
  const sink: AnswerSink = {
    start: record('start'),
    trace: record('trace'),
    citations: record('citations'),
    reasoningDelta: record('reasoningDelta'),
    answerDelta: record('answerDelta'),
    liveOutputDone: record('liveOutputDone'),
    textBlock: record('textBlock'),
    verification: record('verification'),
    finish: record('finish'),
  };
  return { sink, calls };
}

function request(userQuery: string) {
  return {
    userId: 'user-1',
    sessionKeys: undefined,
    modelId: getModelById('gemini-4-hydrogen').id,
    reasoningEffort: undefined,
    documentIds: undefined,
    userQuery,
    turn: {
      id: 'conv-1',
      title: 'Fees',
      userMessageId: 'msg-user',
      history: { turns: [], skippedCount: 0 },
      activeDocTitles: ['Contract'],
      vault: { userId: 'user-1', keys: new Map([['google', encryptApiKey('stored-google-key')]]) },
      usage: { questionsLastMinute: 0, questionsLastDay: 1, demoTokensUsed: 0 },
      tenantMeta: {
        activeDocumentCount: 1,
        scopedChunks: 12,
        scopedTokens: 4_000,
        embeddingProvider: 'google' as const,
        embeddingModel: 'gemini-embedding',
      },
    },
    assistantMessageId: 'msg-assistant',
    signal: new AbortController().signal,
  } as Parameters<typeof answerQuestion>[0];
}

const citation = {
  index: 1,
  chunkId: 'chunk-1',
  documentId: 'doc-1',
  documentTitle: 'Contract',
  versionNumber: 1,
  pageNumber: 2,
  excerpt: 'The monthly fee is $100.',
  content: 'The monthly fee is $100.',
} as unknown as CitationItem;

describe('UI stream sink', () => {
  it('writes a streamed answer exactly as the web chat expects', () => {
    const writes: Array<{ type: string; id?: string }> = [];
    const sink = createUIStreamSink({ write: (part: { type: string }) => writes.push(part) } as never);
    sink.start({ id: 'conv-1', title: 'Fees' });
    sink.reasoningDelta('thinking');
    sink.answerDelta('The fee ');
    sink.trace({ id: 'generate', label: 'Answer', status: 'running' } as never);
    sink.answerDelta('is $100 [1].');
    sink.liveOutputDone();
    sink.textBlock('notice', ' (cut short)');
    sink.verification({} as never);
    sink.finish({ userMessageId: 'u', assistantMessageId: 'a', usage: {} } as never);
    expect(writes.map((w) => (w.id ? `${w.type}:${w.id}` : w.type))).toEqual([
      'start',
      'data-conversation',
      'reasoning-start:reasoning',
      'reasoning-delta:reasoning',
      'reasoning-end:reasoning',
      'text-start:answer',
      'text-delta:answer',
      'data-trace',
      'text-delta:answer',
      'text-end:answer',
      'text-start:answer-notice',
      'text-delta:answer-notice',
      'text-end:answer-notice',
      'data-verification',
      'data-messageIds',
      'data-usage',
      'finish',
    ]);
  });

  it('closes reasoning that no answer text followed', () => {
    const writes: Array<{ type: string }> = [];
    const sink = createUIStreamSink({ write: (part: { type: string }) => writes.push(part) } as never);
    sink.reasoningDelta('thinking');
    sink.liveOutputDone();
    sink.liveOutputDone();
    expect(writes.map((w) => w.type)).toEqual(['reasoning-start', 'reasoning-delta', 'reasoning-end']);
  });
});

describe('answerQuestion', () => {
  it('sends the sources, confidence and checks of a web-path answer live', async () => {
    const verification = { wasSelfAbstained: false } as never;
    vi.mocked(runAgenticToolTurn).mockResolvedValueOnce({
      text: 'The fee is $100 [1].',
      docCitations: [citation],
      externalSources: [],
      confidence: CONFIDENCE_LEVELS.MEDIUM,
      verification,
      inputTokens: 1,
      outputTokens: 1,
      reasoningTokens: 0,
      cachedInputTokens: 0,
      totalTokens: 2,
    });
    const { sink, calls } = recordingSink();
    const result = await answerQuestion(
      { ...request('What is the fee?'), enableWebSearch: true },
      sink
    );
    expect(calls).toContainEqual(['citations', [citation], CONFIDENCE_LEVELS.MEDIUM]);
    expect(calls).toContainEqual(['verification', verification]);
    expect(result).toMatchObject({ confidence: CONFIDENCE_LEVELS.MEDIUM, verification });
  });

  it('never rates an unchecked image answer high', async () => {
    const base = request('What is in this picture?');
    const { sink } = recordingSink();
    const result = await answerQuestion(
      {
        ...base,
        visionMode: 'direct',
        images: [{ dataUrl: 'data:image/png;base64,AA', mediaType: 'image/png', filename: 'a.png' }] as never,
        turn: { ...base.turn, tenantMeta: { ...base.turn.tenantMeta, activeDocumentCount: 0 } },
      },
      sink
    );
    expect(result.confidence).toBe(CONFIDENCE_LEVELS.MEDIUM);
  });

  it('answers a greeting without the graph, saves it and returns it', async () => {
    inserted.length = 0;
    const { sink, calls } = recordingSink();
    const result = await answerQuestion(request('hi'), sink);

    expect(runLangGraphTurn).not.toHaveBeenCalled();
    expect(calls.map((c) => c[0])).toEqual(['start', 'trace', 'textBlock', 'finish']);
    expect(calls[2]).toEqual(['textBlock', 'reply', result.text]);
    expect(result).toMatchObject({
      conversationId: 'conv-1',
      userMessageId: 'msg-user',
      assistantMessageId: 'msg-assistant',
      citations: [],
      confidence: null,
      verification: null,
    });
    expect(inserted).toHaveLength(1);
    expect(inserted[0]).toMatchObject({ id: 'msg-assistant', content: result.text, role: 'assistant' });
  });

  it('streams a grounded answer to the sink and returns the checked result', async () => {
    inserted.length = 0;
    vi.mocked(runLangGraphTurn).mockImplementationOnce(async (params) => {
      params.onStep({ id: 'retrieve', label: 'Search', status: 'done' } as never);
      params.onCitations([citation], CONFIDENCE_LEVELS.HIGH);
      params.onReasoning?.('Looking at the fee.');
      params.onText('The monthly fee is ');
      params.onText('$100 [1].');
      return {
        outcome: 'answered',
        scope: 'focused',
        answer: 'The monthly fee is $100 [1].',
        reasoning: 'Looking at the fee.',
        finishReason: 'stop',
        citations: [citation],
        contextTokens: 40,
        activeDocumentCount: 1,
        confidence: CONFIDENCE_LEVELS.HIGH,
        flaggedClaims: [],
        rounds: 1,
        searchCount: 1,
        stillMissing: [],
        documentCount: 1,
        secondLooks: 0,
        secondLookFinds: 0,
        retrievalMs: 5,
        reply: '',
        degraded: false,
      } as never;
    });
    const { sink, calls } = recordingSink();
    const result = await answerQuestion(request('What is the monthly fee?'), sink);

    expect(calls.map((c) => c[0])).toEqual([
      'start',
      'trace',
      'citations',
      'reasoningDelta',
      'answerDelta',
      'answerDelta',
      'liveOutputDone',
      'verification',
      'finish',
    ]);
    expect(result.text).toBe('The monthly fee is $100 [1].');
    expect(result.citations).toEqual([citation]);
    expect(result.confidence).toBe(CONFIDENCE_LEVELS.HIGH);
    expect(result.verification?.citedIndices).toEqual([1]);
    expect(calls.at(-1)).toEqual(['finish', result]);
    expect(inserted[0]).toMatchObject({ id: 'msg-assistant', content: result.text });
  });

  it('streams the same parts in the same order for an abstained answer', async () => {
    vi.mocked(runLangGraphTurn).mockImplementationOnce(
      async () => ({ outcome: 'abstained', scope: 'focused', activeDocumentCount: 2, documentCount: 2 }) as never
    );
    const writes: Array<{ type: string; id?: string }> = [];
    const sink = createUIStreamSink({ write: (part: { type: string }) => writes.push(part) } as never);
    await answerQuestion(request('What is the fee?'), sink);
    expect(writes.map((w) => (w.id ? `${w.type}:${w.id}` : w.type))).toEqual([
      'start',
      'data-conversation',
      'data-trace',
      'data-citations',
      'text-start:direct-reply',
      'text-delta:direct-reply',
      'text-end:direct-reply',
      'data-messageIds',
      'data-usage',
      'finish',
    ]);
  });

  it('resolves stored keys from the snapshot startTurn read, without a transaction', async () => {
    transactions.length = 0;
    let resolvedKey: string | undefined;
    vi.mocked(runLangGraphTurn).mockImplementationOnce(async (params) => {
      expect(params.tenantMeta).toEqual(request('q').turn.tenantMeta);
      resolvedKey = (await resolveProviderKey('user-1', 'google'))?.apiKey;
      return { outcome: 'abstained', scope: 'focused', activeDocumentCount: 1, documentCount: 1 } as never;
    });
    await answerQuestion(request('What is the fee?'), recordingSink().sink);

    expect(resolvedKey).toBe('stored-google-key');
    // Only the answer is saved; no key was read from the database.
    expect(transactions).toHaveLength(1);
  });

  it('saves a shared-key answer and settles its charge in one transaction', async () => {
    transactions.length = 0;
    keyState.source = 'demo';
    vi.mocked(settleDemoTokens).mockClear();
    vi.mocked(settleDemoTokensIn).mockClear();
    try {
      await answerQuestion(request('hi'), recordingSink().sink);
    } finally {
      keyState.source = 'session';
    }
    expect(transactions).toHaveLength(1);
    expect(settleDemoTokensIn).toHaveBeenCalledTimes(1);
    expect(vi.mocked(settleDemoTokensIn).mock.calls[0]?.[0]).toBe(transactions[0]);
    expect(settleDemoTokens).not.toHaveBeenCalled();
  });

  it('refuses a shared-key question over the daily limit from the usage startTurn read', async () => {
    keyState.source = 'demo';
    const overLimit = request('What is the fee?');
    overLimit.turn.usage = { questionsLastMinute: 0, questionsLastDay: 10_000, demoTokensUsed: 0 };
    try {
      await expect(answerQuestion(overLimit, recordingSink().sink)).rejects.toThrow(
        'Daily demo message limit reached'
      );
    } finally {
      keyState.source = 'session';
    }
  });

  describe('when the turn fails', () => {
    it('settles the shared-key booking at zero, reports an error step and rethrows', async () => {
      inserted.length = 0;
      keyState.source = 'demo';
      vi.mocked(settleDemoTokens).mockClear();
      vi.mocked(reserveDemoTokens).mockClear();
      vi.mocked(runLangGraphTurn).mockImplementationOnce(async (params) => {
        params.onStep({ id: 'retrieve', label: 'Search', status: 'running' } as never);
        throw new Error('provider down');
      });
      const { sink, calls } = recordingSink();
      try {
        await expect(answerQuestion(request('What is the fee?'), sink)).rejects.toThrow('provider down');
      } finally {
        keyState.source = 'session';
      }
      expect(reserveDemoTokens).toHaveBeenCalledTimes(1);
      expect(settleDemoTokens).toHaveBeenCalledTimes(1);
      expect(vi.mocked(settleDemoTokens).mock.calls[0]?.slice(1)).toEqual([1_000, 0]);
      expect(calls.map((c) => c[0])).not.toContain('finish');
      const last = calls.at(-1);
      expect(last?.[0]).toBe('trace');
      expect(last?.[1]).toMatchObject({ id: 'retrieve', status: 'error' });
      expect(inserted).toHaveLength(0);
    });

    it('keeps the reservation and saves the streamed text when the user stops', async () => {
      inserted.length = 0;
      keyState.source = 'demo';
      vi.mocked(settleDemoTokens).mockClear();
      const controller = new AbortController();
      vi.mocked(runLangGraphTurn).mockImplementationOnce(async (params) => {
        params.onCitations([citation], CONFIDENCE_LEVELS.HIGH);
        params.onText('The fee is ');
        controller.abort();
        throw new Error('aborted');
      });
      const { sink, calls } = recordingSink();
      try {
        await expect(
          answerQuestion({ ...request('What is the fee?'), signal: controller.signal }, sink)
        ).rejects.toThrow('aborted');
      } finally {
        keyState.source = 'session';
      }
      // Reserved 1,000 and billed the whole reservation: stopping early is never free.
      expect(vi.mocked(settleDemoTokens).mock.calls[0]?.slice(1)).toEqual([1_000, 1_000]);
      expect(calls.map((c) => c[0])).not.toContain('finish');
      // The stopped answer is saved in the background; let it run.
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(inserted).toHaveLength(1);
      expect(inserted[0]).toMatchObject({
        id: 'msg-assistant',
        content: 'The fee is',
        usage: null,
        confidence: CONFIDENCE_LEVELS.HIGH,
      });
    });
  });
});
