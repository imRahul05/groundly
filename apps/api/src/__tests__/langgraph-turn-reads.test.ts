import { describe, expect, it, vi } from 'vitest';
import type { RagGraphDeps } from '../langgraph/graph.js';

vi.mock('../services/search-outline.js', () => ({
  loadSearchOutline: vi.fn(async () => ({ text: 'Contract: Fees', isSmall: false })),
}));
vi.mock('../services/rag.js', () => ({
  retrieveGroundedContext: vi.fn(async () => ({})),
}));
vi.mock('../langgraph/models.js', () => ({
  createAiSdkAnswerer: vi.fn(() => ({ modelId: 'answer' })),
  createAiSdkHelper: vi.fn(() => ({ modelId: 'helper' })),
}));
const captured: { deps: RagGraphDeps | null } = { deps: null };
vi.mock('../langgraph/graph.js', () => ({
  runRagGraph: vi.fn(async (deps: RagGraphDeps) => {
    captured.deps = deps;
    await deps.retrieve({ query: 'q', plan: Promise.resolve({ searches: [], wantsEveryItem: false }) });
    return {};
  }),
}));

const { runLangGraphTurn } = await import('../langgraph/turn.js');
const { loadSearchOutline } = await import('../services/search-outline.js');
const { retrieveGroundedContext } = await import('../services/rag.js');

const model = {
  modelOption: { id: 'm', label: 'Model', supportsReasoning: false },
  reasoning: 'off',
} as never;

function params(scopedTokens: number) {
  return {
    userId: 'user-1',
    question: 'What is the fee?',
    history: { turns: [], skippedCount: 0 },
    documentIds: undefined,
    sessionKeys: undefined,
    abortSignal: new AbortController().signal,
    answerModel: model,
    helperModel: model,
    ledger: {} as never,
    documentTitles: ['Contract'],
    tenantMeta: {
      activeDocumentCount: 1,
      scopedChunks: 10,
      scopedTokens,
      embeddingProvider: null,
      embeddingModel: null,
    },
    conversationId: 'conv-1',
    onStep: () => undefined,
    onCitations: () => undefined,
    onText: () => undefined,
    onReasoning: () => undefined,
  };
}

describe('database reads at the start of a graph turn', () => {
  it('skips the section outline when the documents are sent whole', async () => {
    vi.mocked(loadSearchOutline).mockClear();
    await runLangGraphTurn(params(2_000));
    expect(loadSearchOutline).not.toHaveBeenCalled();
    expect(captured.deps?.outline).toBe('');
  });

  it('loads the outline for a larger document set', async () => {
    vi.mocked(loadSearchOutline).mockClear();
    await runLangGraphTurn(params(20_000));
    expect(loadSearchOutline).toHaveBeenCalledTimes(1);
    expect(captured.deps?.outline).toBe('Contract: Fees');
  });

  it("passes the turn's document totals to every search round", async () => {
    vi.mocked(retrieveGroundedContext).mockClear();
    const turn = params(20_000);
    await runLangGraphTurn(turn);
    expect(vi.mocked(retrieveGroundedContext).mock.calls[0]?.[0].tenantMeta).toBe(turn.tenantMeta);
  });
});
