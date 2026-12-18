import { describe, expect, it, vi } from 'vitest';
import { CONFIDENCE_LEVELS, getModelById, type CitationItem } from '@groundly/shared';

const inserted: Array<Record<string, unknown>> = [];

vi.mock('../db/client.js', () => ({
  withTenantDb: vi.fn(async (_userId: string, fn: (tx: unknown) => unknown) =>
    fn({
      insert: () => ({
        values: async (row: Record<string, unknown>) => {
          inserted.push(row);
        },
      }),
    })
  ),
}));
vi.mock('../services/demo-quota.js', () => ({
  assertDemoChatAllowed: vi.fn(),
  estimateDemoReservation: vi.fn(() => 1_000),
  getRemainingDemoTokens: vi.fn(async () => 50_000),
  reserveDemoTokens: vi.fn(),
  settleDemoTokens: vi.fn(async () => undefined),
}));
vi.mock('../services/providers.js', () => {
  class FreeTierModelError extends Error {}
  const modelOption = { id: 'gemini-4-hydrogen', label: 'Gemini', provider: 'google', contextWindow: 1_000_000 };
  return {
    FreeTierModelError,
    resolveLanguageModel: vi.fn(async () => ({ modelOption, keySource: 'session', reasoning: 'off' })),
    resolveFastRouterModel: vi.fn(async () => ({ modelOption, keySource: 'session', reasoning: 'off' })),
  };
});
vi.mock('../langgraph/turn.js', () => ({ runLangGraphTurn: vi.fn() }));

const { answerQuestion } = await import('../answer/engine.js');
const { createUIStreamSink } = await import('../answer/ui-stream-sink.js');
const { runLangGraphTurn } = await import('../langgraph/turn.js');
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
      history: { turns: [] },
      activeDocTitles: ['Contract'],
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
});
