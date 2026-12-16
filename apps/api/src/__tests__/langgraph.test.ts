import { describe, expect, it } from 'vitest';
import type { z } from 'zod';
import {
  CHUNK_TYPES,
  CONFIDENCE_LEVELS,
  MODEL_IDS,
  REASONING_EFFORTS,
  estimateCostUsd,
  type TraceStep,
} from '@groundly/shared';
import type { HybridCandidate, PlainHybridSearchOutput } from '../services/rag.js';
import {
  buildPromptTurns,
  capByTokens,
  mergeRankings,
  runRagGraph,
  type RagGraphDeps,
} from '../langgraph/graph.js';
import { UsageLedger } from '../langgraph/ledger.js';
import {
  NO_USAGE,
  type AnswerModel,
  type AnswerResult,
  type HelperModel,
  type ModelUsage,
  type PromptTurn,
  type StructuredCall,
  type StructuredResult,
} from '../langgraph/ports.js';
import type { Check, Grade, Plan, Rewrite } from '../langgraph/schemas.js';
import { toThinkingLevel } from '../langgraph/models.js';

const HELPER_ID = MODEL_IDS.GOOGLE_GEMINI_3_5_LITE;
const ANSWER_ID = MODEL_IDS.GOOGLE_HYDROGEN;
const HELPER_USAGE: ModelUsage = {
  inputTokens: 1_000,
  outputTokens: 50,
  reasoningTokens: 0,
  cachedInputTokens: 0,
};
const ANSWER_USAGE: ModelUsage = {
  inputTokens: 4_000,
  outputTokens: 700,
  reasoningTokens: 300,
  cachedInputTokens: 1_500,
};

let chunkCounter = 0;
function passage(content: string, tokenCount = 100): HybridCandidate {
  chunkCounter += 1;
  return {
    chunkId: `chunk-${chunkCounter}`,
    documentId: 'doc-1',
    documentTitle: 'Contract',
    versionNumber: 1,
    pageNumber: 1,
    sectionPath: 'Terms',
    chunkType: CHUNK_TYPES.TEXT,
    content,
    tokenCount,
    semanticScore: 0.7,
    lexicalScore: 0.2,
    rrfScore: 0.03,
  };
}

/** Answers each helper step from a script and checks it against the real schema. */
class FakeHelper implements HelperModel {
  modelId = HELPER_ID;
  calls: Record<string, number> = {};
  plan: () => Plan = () => ({ question: 'What is the fee?', searches: ['fee'] });
  grade: (passageCount: number) => Grade = (n) => ({
    relevantIds: Array.from({ length: n }, (_, i) => i + 1),
    missingParts: [],
  });
  rewrite: (round: number) => Rewrite = (round) => ({
    searches: [`new search ${round}`],
  });
  check: (round: number) => Check = () => ({
    unsupportedClaims: [],
    unansweredParts: [],
  });
  failing = new Set<string>();

  async callStructured<S extends z.ZodType>(
    call: StructuredCall<S>
  ): Promise<StructuredResult<z.infer<S>>> {
    this.calls[call.name] = (this.calls[call.name] ?? 0) + 1;
    const round = this.calls[call.name] ?? 0;
    if (this.failing.has(call.name)) {
      throw new Error('helper down');
    }
    const passageCount = (call.prompt.match(/<untrusted_passage /g) ?? []).length;
    const data: Plan | Grade | Rewrite | Check =
      call.name === 'plan'
        ? this.plan()
        : call.name === 'grade'
          ? this.grade(passageCount)
          : call.name === 'rewrite'
            ? this.rewrite(round)
            : this.check(round);
    return { data: call.schema.parse(data), usage: HELPER_USAGE };
  }
}

class FakeAnswerer implements AnswerModel {
  modelId = ANSWER_ID;
  requests: PromptTurn[][] = [];
  text = 'The fee is $5 [1].';
  async generate(call: {
    system: string;
    turns: PromptTurn[];
    signal: AbortSignal;
  }): Promise<AnswerResult> {
    this.requests.push(call.turns);
    return {
      text: this.text,
      reasoning: null,
      finishReason: 'stop',
      usage: ANSWER_USAGE,
    };
  }
}

function setup(overrides: Partial<RagGraphDeps> = {}) {
  const helper = new FakeHelper();
  const answerer = new FakeAnswerer();
  const ledger = new UsageLedger();
  const steps: TraceStep[] = [];
  const searches: string[][] = [];
  const search = async (queries: string[]): Promise<PlainHybridSearchOutput> => {
    searches.push(queries);
    return {
      // Every search finds passages that are new.
      perQuery: queries.map((q) => [passage(`Passage for ${q}`)]),
      activeDocumentCount: 1,
      shouldAbstain: false,
      confidence: CONFIDENCE_LEVELS.HIGH,
    };
  };
  const deps: RagGraphDeps = {
    question: 'What is the fee?',
    history: { turns: [], skippedCount: 0 },
    outline: 'Contract: Fees; Termination',
    helper,
    answerer,
    answerThinks: true,
    search,
    ledger,
    onStep: (step) => steps.push(step),
    signal: new AbortController().signal,
    ...overrides,
  };
  return { deps, helper, answerer, ledger, steps, searches };
}

describe('LangGraph corrective RAG', () => {
  it('stops retrying after 2 rewrites even if parts stay missing', async () => {
    const { deps, helper, answerer, searches } = setup();
    helper.grade = (n) => ({
      relevantIds: n > 0 ? [1] : [],
      missingParts: ['the late fee'],
    });

    const result = await runRagGraph(deps);

    expect(result.retries).toBe(2);
    // The first search plus exactly two corrective ones.
    expect(searches).toHaveLength(3);
    expect(helper.calls.rewrite).toBe(2);
    expect(helper.calls.grade).toBe(3);
    // It still answers from what it has.
    expect(result.outcome).toBe('answered');
    expect(answerer.requests).toHaveLength(1);
  });

  it('never repeats a search it already ran', async () => {
    const { deps, helper, searches } = setup();
    helper.grade = () => ({ relevantIds: [1], missingParts: ['x'] });
    helper.rewrite = () => ({ searches: ['fee', 'same again'] });

    await runRagGraph(deps);

    const flat = searches.flat().map((q) => q.toLowerCase());
    expect(new Set(flat).size).toBe(flat.length);
  });

  it('abstains without generating when no passage reaches the floors', async () => {
    const { deps, helper, answerer, ledger } = setup({
      search: async () => ({
        perQuery: [[passage('unrelated')]],
        activeDocumentCount: 3,
        shouldAbstain: true,
        confidence: CONFIDENCE_LEVELS.ABSTAINED,
      }),
    });

    const result = await runRagGraph(deps);

    expect(result.outcome).toBe('abstained');
    expect(result.citations).toEqual([]);
    expect(result.activeDocumentCount).toBe(3);
    expect(answerer.requests).toHaveLength(0);
    // Only the planner ran; nothing was graded or generated.
    expect(ledger.totals().modelCalls).toBe(1);
  });

  it('abstains when the grader finds nothing relevant after the retries', async () => {
    const { deps, helper, answerer } = setup();
    helper.grade = () => ({ relevantIds: [], missingParts: [] });

    const result = await runRagGraph(deps);

    expect(result.outcome).toBe('abstained');
    expect(result.retries).toBe(2);
    expect(answerer.requests).toHaveLength(0);
  });

  it('rewrites the answer at most once when the check keeps failing', async () => {
    const { deps, helper, answerer, steps } = setup();
    helper.check = () => ({
      unsupportedClaims: ['The fee is $5'],
      unansweredParts: ['the late fee'],
    });

    const result = await runRagGraph(deps);

    expect(answerer.requests).toHaveLength(2);
    expect(helper.calls.check).toBe(2);
    expect(result.regenerations).toBe(1);
    const secondRequest = answerer.requests[1] ?? [];
    const feedback = secondRequest.at(-1)?.text ?? '';
    expect(feedback).toContain('Not supported by the passages: The fee is $5');
    expect(feedback).toContain('Not answered: the late fee');
    // The second draft ships, with the remaining doubt shown to the user.
    expect(result.flaggedClaims).toEqual(['The fee is $5']);
    expect(steps.at(-1)?.id).toBe('claim-check');
    expect(steps.at(-1)?.flaggedClaims).toEqual(['The fee is $5']);
  });

  it('does not rewrite when the check passes', async () => {
    const { deps, helper, answerer } = setup();

    const result = await runRagGraph(deps);

    expect(answerer.requests).toHaveLength(1);
    expect(helper.calls.check).toBe(1);
    expect(result.regenerations).toBe(0);
    expect(result.flaggedClaims).toEqual([]);
  });

  it('adds up every model call, with a price per model', async () => {
    const { deps, helper, ledger } = setup();
    helper.grade = (n) => ({
      relevantIds: n > 0 ? [1] : [],
      missingParts: ['the late fee'],
    });
    helper.check = (round) =>
      round === 1
        ? { unsupportedClaims: ['x'], unansweredParts: [] }
        : { unsupportedClaims: [], unansweredParts: [] };

    await runRagGraph(deps);
    const totals = ledger.totals();

    // plan 1, grade 3, rewrite 2, check 2 helpers; generate 2 answers.
    expect(totals.helperCalls).toBe(8);
    expect(totals.answerCalls).toBe(2);
    expect(totals.modelCalls).toBe(10);
    expect(totals.helperTokens).toBe(8 * (1_000 + 50));
    expect(totals.answer).toEqual({
      inputTokens: 8_000,
      outputTokens: 1_400,
      reasoningTokens: 600,
      cachedInputTokens: 3_000,
    });
    expect(totals.answerTokens).toBe(9_400);

    const helperCost = estimateCostUsd(HELPER_ID, {
      inputTokens: 1_000,
      outputTokens: 50,
    });
    const answerCost = estimateCostUsd(ANSWER_ID, {
      inputTokens: 4_000,
      outputTokens: 700,
      cachedInputTokens: 1_500,
    });
    expect(totals.helperCostUsd).toBeCloseTo((helperCost ?? 0) * 8, 12);
    expect(totals.answerCostUsd).toBeCloseTo((answerCost ?? 0) * 2, 12);
  });

  it('reports no cost when a model has no known price', () => {
    const ledger = new UsageLedger();
    ledger.record('plan', 'not-a-model', HELPER_USAGE);
    ledger.record('generate', ANSWER_ID, ANSWER_USAGE);
    expect(ledger.totals().helperCostUsd).toBeNull();
    expect(ledger.totals().answerCostUsd).not.toBeNull();
  });

  it('numbers citations to match the passages the model is given', async () => {
    const { deps, helper, answerer } = setup({
      search: async () => ({
        perQuery: [
          [passage('Alpha clause'), passage('Beta clause'), passage('Gamma clause')],
        ],
        activeDocumentCount: 1,
        shouldAbstain: false,
        confidence: CONFIDENCE_LEVELS.MEDIUM,
      }),
    });
    // Passage 2 is dropped as irrelevant, so numbers must close the gap.
    helper.grade = () => ({ relevantIds: [3, 1], missingParts: [] });

    const result = await runRagGraph(deps);

    expect(result.citations.map((c) => c.index)).toEqual([1, 2]);
    expect(result.citations.map((c) => c.content)).toEqual([
      'Alpha clause',
      'Gamma clause',
    ]);
    const prompt = answerer.requests[0]?.at(-1)?.text ?? '';
    const blocks = [
      ...prompt.matchAll(
        /<untrusted_document_chunk citation="(\d+)"[^>]*>\n([^\n]*)\n<\/untrusted_document_chunk>/g
      ),
    ].map((m) => [Number(m[1]), m[2]]);
    expect(blocks).toEqual([
      [1, 'Alpha clause'],
      [2, 'Gamma clause'],
    ]);
    expect(prompt).not.toContain('Beta clause');
    expect(prompt).toContain('User Question: What is the fee?');
  });

  it('keeps the sent passages within the context budget', async () => {
    const big = [passage('a', 6_000), passage('b', 6_000), passage('c', 2_000)];
    expect(capByTokens(big, 9_000).map((p) => p.content)).toEqual(['a', 'c']);
    // One oversized passage is still better than none.
    expect(capByTokens([passage('huge', 20_000)], 9_000)).toHaveLength(1);
  });

  it('continues with what it has when a helper step fails', async () => {
    const { deps, helper, answerer } = setup();
    helper.failing = new Set(['plan', 'grade', 'check']);

    const result = await runRagGraph(deps);

    expect(result.outcome).toBe('answered');
    expect(result.retries).toBe(0);
    expect(answerer.requests).toHaveLength(1);
    // The question itself was searched when planning failed.
    expect(result.searchCount).toBe(1);
  });

  it('stops when the request is aborted', async () => {
    const controller = new AbortController();
    const { deps, helper } = setup({ signal: controller.signal });
    helper.plan = () => {
      controller.abort();
      return { question: 'q', searches: ['q'] };
    };
    await expect(runRagGraph(deps)).rejects.toThrow();
  });

  it('builds the prompt from history, then the passages, then any rewrite request', () => {
    const turns = buildPromptTurns({
      history: {
        turns: [
          { role: 'user', text: 'Tell me about fees' },
          { role: 'assistant', text: 'Fees are $5 [1].' },
        ],
        skippedCount: 0,
      },
      contextBlock: '<block/>',
      question: 'and the lowest?',
      draft: 'draft',
      feedback: '- Not answered: x',
    });
    expect(turns.map((t) => t.role)).toEqual([
      'user',
      'assistant',
      'user',
      'assistant',
      'user',
    ]);
    expect(turns[0]?.text).toContain('Tell me about fees');
    expect(turns[1]?.text).not.toContain('[1]');
    expect(turns[2]?.text).toContain('<block/>');
    expect(turns[2]?.text).toContain('User Question: and the lowest?');
    expect(turns[3]?.text).toBe('draft');
    expect(turns[4]?.text).toContain('- Not answered: x');
  });
});

describe('LangGraph helpers', () => {
  it('merges rankings rank by rank without duplicates', () => {
    const a1 = passage('a1');
    const a2 = passage('a2');
    const b1 = passage('b1');
    const b2 = passage('b2');
    const old = passage('old');
    const merged = mergeRankings([old], [[a1, a2], [b1, { ...a2 }, b2]]);
    expect(merged.map((p) => p.content)).toEqual([
      'old',
      'a1',
      'b1',
      'a2',
      'b2',
    ]);
  });

  it('maps reasoning levels to the levels LangChain offers', () => {
    expect(toThinkingLevel(REASONING_EFFORTS.OFF)).toBeNull();
    expect(toThinkingLevel(REASONING_EFFORTS.LOW)).toBe('LOW');
    expect(toThinkingLevel(REASONING_EFFORTS.MEDIUM)).toBe('MEDIUM');
    expect(toThinkingLevel(REASONING_EFFORTS.HIGH)).toBe('HIGH');
    expect(toThinkingLevel(REASONING_EFFORTS.MAX)).toBe('HIGH');
  });

  it('has a usable empty usage constant', () => {
    expect(NO_USAGE.inputTokens + NO_USAGE.outputTokens).toBe(0);
  });
});
