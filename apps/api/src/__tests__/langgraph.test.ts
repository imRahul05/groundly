import { describe, expect, it } from 'vitest';
import { CONFIDENCE_LEVELS, estimateCostUsd } from '@groundly/shared';
import { runRagGraph } from '../langgraph/graph.js';
import { fitEvidenceToBudget, mergeEvidence, toEvidence, type FactState } from '../langgraph/evidence.js';
import { UsageLedger } from '../langgraph/ledger.js';
import {
  ANSWER_ID,
  ANSWER_USAGE,
  HELPER_ID,
  HELPER_USAGE,
  harness,
  passage,
} from '../langgraph/testing/fakes.js';

const BASE = 'The base fee is $100 per month.';
const ORDER =
  'Deductions apply in this order: first the loyalty credit, then the discount.';

function factsFor(...entries: [string, number[]][]) {
  return {
    facts: entries.map(([fact, ids], i) => ({
      factId: i + 1,
      fact,
      status: 'found' as const,
      passageIds: ids,
      newSearch: '',
    })),
  };
}

describe('focused questions', () => {
  it('keeps a clause that sets the order of steps even if no fact cites it', async () => {
    const base = passage(BASE);
    const order = passage(ORDER);
    const h = harness({ confidence: CONFIDENCE_LEVELS.MEDIUM, retrieve: () => [base, order] });
    // The assessor names only the base passage, as the old grader once did.
    h.helper.scripts.assess = () => factsFor(['the fee', [1]]);

    const result = await runRagGraph(h.deps);

    expect(result.outcome).toBe('answered');
    expect(result.citations.map((c) => c.content)).toEqual([BASE, ORDER]);
    expect(h.answerer.requests[0]?.at(-1)?.text).toContain(ORDER);
  });

  it('searches for exactly the missing base amount, then answers', async () => {
    const rate = passage('The rate is 5 percent of the base.');
    const base = passage(BASE);
    const h = harness({
      confidence: CONFIDENCE_LEVELS.MEDIUM,
      retrieve: (query) => (query === 'base monthly fee amount' ? [base] : [rate]),
    });
    h.helper.scripts.plan = () => ({
      question: 'What is the fee?',
      searches: [],
      requiredFacts: ['the rate', 'the base amount'],
      scope: 'focused',
      wantsEveryItem: false, aboutDocuments: false,
      fields: [],
    });
    h.helper.scripts.assess = (_prompt, round) =>
      round === 1
        ? {
            facts: [
              { factId: 1, fact: 'the rate', status: 'found', passageIds: [1], newSearch: '' },
              { factId: 2, fact: 'the base amount', status: 'missing', passageIds: [], newSearch: 'base monthly fee amount' },
            ],
          }
        : factsFor(['the rate', [1]], ['the base amount', [2]]);

    const result = await runRagGraph(h.deps);

    expect(h.queries).toEqual(['What is the fee?', 'base monthly fee amount']);
    expect(result.rounds).toBe(1);
    expect(result.stillMissing).toEqual([]);
    expect(result.citations.map((c) => c.content)).toEqual([rate.content, BASE]);
    // Round 2 searched only for the missing fact.
    expect(h.queries).toHaveLength(2);
  });

  it('adds a fact the plan forgot and searches for it', async () => {
    const h = harness({ confidence: CONFIDENCE_LEVELS.MEDIUM, retrieve: (q, n) => [passage(`text ${q} ${n}`)] });
    h.helper.scripts.assess = (_p, round) =>
      round === 1
        ? {
            facts: [
              { factId: 1, fact: 'the fee', status: 'found', passageIds: [1], newSearch: '' },
              { factId: 0, fact: 'the effective date', status: 'missing', passageIds: [], newSearch: 'effective date of fees' },
            ],
          }
        : factsFor(['the fee', [1]], ['the effective date', [2]]);

    await runRagGraph(h.deps);

    expect(h.queries[1]).toBe('effective date of fees');
  });

  it('stops after 2 search rounds and tells the answer what is still missing', async () => {
    const h = harness({ confidence: CONFIDENCE_LEVELS.MEDIUM, retrieve: (q, n) => [passage(`new passage ${n} for ${q}`)] });
    h.helper.scripts.assess = (_p, round) => ({
      facts: [
        { factId: 1, fact: 'the fee', status: 'found', passageIds: [1], newSearch: '' },
        { factId: 2, fact: 'the late fee', status: 'missing', passageIds: [], newSearch: `late fee wording ${round}` },
      ],
    });
    h.helper.scripts.plan = () => ({
      question: 'What is the fee?',
      searches: [],
      requiredFacts: ['the fee', 'the late fee'],
      scope: 'focused',
      wantsEveryItem: false, aboutDocuments: false,
      fields: [],
    });

    const result = await runRagGraph(h.deps);

    expect(h.queries).toHaveLength(3);
    expect(h.helper.calls.assess).toBe(3);
    expect(result.rounds).toBe(2);
    expect(result.stillMissing).toEqual(['the late fee']);
    const prompt = h.answerer.requests[0]?.at(-1)?.text ?? '';
    expect(prompt).toContain('did not find these facts');
    expect(prompt).toContain('- the late fee');
    expect(result.outcome).toBe('answered');
  });

  it('stops early when a round adds no new passage', async () => {
    const only = passage(BASE);
    const h = harness({ confidence: CONFIDENCE_LEVELS.MEDIUM, retrieve: () => [only] });
    h.helper.scripts.assess = () => ({
      facts: [
        { factId: 1, fact: 'the fee', status: 'missing', passageIds: [], newSearch: 'fee again' },
      ],
    });

    const result = await runRagGraph(h.deps);

    expect(h.queries).toHaveLength(2);
    expect(h.helper.calls.assess).toBe(1);
    expect(result.outcome).toBe('answered');
  });

  it('abstains without any model call beyond the plan when retrieval would abstain', async () => {
    const h = harness({ retrieve: () => [] });

    const result = await runRagGraph(h.deps);

    expect(result.outcome).toBe('abstained');
    expect(h.answerer.requests).toHaveLength(0);
    expect(h.ledger.totals().modelCalls).toBe(1);
  });

  it('still answers, saying what was not found, when passages exist but no fact is found', async () => {
    const h = harness({ confidence: CONFIDENCE_LEVELS.MEDIUM, retrieve: () => [passage('Unrelated text.')] });
    h.helper.scripts.assess = () => ({
      facts: [{ factId: 1, fact: 'the fee', status: 'missing', passageIds: [], newSearch: '' }],
    });

    const result = await runRagGraph(h.deps);

    expect(result.outcome).toBe('answered');
    expect(result.stillMissing).toEqual(['the fee']);
  });

  it('streams the answer, then checks it, and never rewrites a shown answer', async () => {
    const h = harness({ retrieve: () => [passage(BASE)] });
    h.answerer.text = 'Zebra quantum flux capacitor overheated yesterday [1].';
    h.helper.scripts.check = () => ({ unsupported: [1] });

    const result = await runRagGraph(h.deps);

    const order = h.events.filter((e) => e === 'citations' || e === 'text' || e === 'step:claim-check');
    expect(order[0]).toBe('citations');
    expect(order.at(-1)).toBe('step:claim-check');
    expect(order.filter((e) => e === 'text').length).toBeGreaterThan(2);
    expect(h.answerer.requests).toHaveLength(1);
    expect(result.flaggedClaims).toHaveLength(1);
  });

  it('writes an empty answer again once, and no more', async () => {
    const h = harness({ retrieve: () => [passage(BASE)] });
    h.answerer.texts = ['', ''];

    await runRagGraph(h.deps);

    expect(h.answerer.requests).toHaveLength(2);
  });

  it('continues with what it has when helper steps fail', async () => {
    const h = harness({ retrieve: () => [passage(BASE)] });
    h.helper.failing = new Set(['plan', 'assess', 'check']);

    const result = await runRagGraph(h.deps);

    expect(result.outcome).toBe('answered');
    expect(result.searchCount).toBe(1);
    expect(result.rounds).toBe(0);
  });

  it('stops when the request is aborted', async () => {
    const controller = new AbortController();
    const h = harness({
      retrieve: () => [passage(BASE)],
      overrides: { signal: controller.signal },
    });
    h.helper.scripts.plan = () => {
      controller.abort();
      return { action: 'retrieve', reply: '', question: 'q', searches: [], requiredFacts: [], scope: 'focused', wantsEveryItem: false, aboutDocuments: false, fields: [] };
    };
    await expect(runRagGraph(h.deps)).rejects.toThrow();
  });

  it('numbers citations to match the passages in the prompt', async () => {
    const a = passage('Alpha clause');
    const b = passage('Beta clause');
    const h = harness({ retrieve: () => [a, b] });

    const result = await runRagGraph(h.deps);

    expect(result.citations.map((c) => c.index)).toEqual([1, 2]);
    const prompt = h.answerer.requests[0]?.at(-1)?.text ?? '';
    const blocks = [
      ...prompt.matchAll(
        /<untrusted_document_chunk citation="(\d+)"[^>]*>\n([^\n]*)\n<\/untrusted_document_chunk>/g
      ),
    ].map((m) => [Number(m[1]), m[2]]);
    expect(blocks).toEqual([[1, 'Alpha clause'], [2, 'Beta clause']]);
  });
});

describe('evidence', () => {
  it('never shrinks when more is added', () => {
    const a = toEvidence(passage('a'));
    const b = toEvidence(passage('b'));
    const merged = mergeEvidence(mergeEvidence([], [a, b]), [toEvidence({ ...a.item })]);
    expect(merged.map((p) => p.item.content)).toEqual(['a', 'b']);
    expect(mergeEvidence(merged, [])).toHaveLength(2);
  });

  it('is not trimmed while it fits the budget', () => {
    const evidence = [toEvidence(passage('a')), toEvidence(passage('b'))];
    const fit = fitEvidenceToBudget(evidence, [], 10_000);
    expect(fit.cut).toEqual([]);
    expect(fit.kept).toHaveLength(2);
  });

  it('trims found-fact passages last, then neighbours, then the rest by rank', () => {
    const big = (name: string, extra: object) =>
      toEvidence(passage(`${name} ${'word '.repeat(400)}`, extra));
    const rest1 = big('rest1', { documentId: 'd2', sectionPath: 'Other' });
    const neighbour = big('neighbour', { sectionPath: 'Terms > Notice' });
    const found = big('found', { sectionPath: 'Terms > Fees' });
    const rest2 = big('rest2', { documentId: 'd3', sectionPath: 'Else' });
    const facts: FactState[] = [
      { fact: 'f', status: 'found', chunkIds: [found.item.chunkId], newSearch: '' },
    ];
    // Budget for two passages.
    const budget = found.tokens * 2 + 5;

    const fit = fitEvidenceToBudget([rest1, neighbour, found, rest2], facts, budget);

    expect(fit.kept.map((p) => p.item.content.split(' ')[0])).toEqual(['neighbour', 'found']);
    expect(fit.cut.map((p) => p.item.content.split(' ')[0])).toEqual(['rest1', 'rest2']);
  });
});

describe('usage and model settings', () => {
  it('adds up every call with a price per model', () => {
    const ledger = new UsageLedger();
    ledger.record('plan', HELPER_ID, HELPER_USAGE);
    ledger.record('assess', HELPER_ID, HELPER_USAGE);
    ledger.record('generate', ANSWER_ID, ANSWER_USAGE);
    ledger.record('generate', ANSWER_ID, ANSWER_USAGE);
    const totals = ledger.totals();
    expect(totals.modelCalls).toBe(4);
    expect(totals.helperTokens).toBe(2 * 1_050);
    expect(totals.answer.outputTokens).toBe(1_400);
    expect(totals.answer.reasoningTokens).toBe(600);
    expect(totals.answerCostUsd).toBeCloseTo(
      2 * (estimateCostUsd(ANSWER_ID, { inputTokens: 4_000, outputTokens: 700, cachedInputTokens: 1_500 }) ?? 0),
      12
    );
  });

  it('reports no cost for a model without a price', () => {
    const ledger = new UsageLedger();
    ledger.record('plan', 'not-a-model', HELPER_USAGE);
    expect(ledger.totals().helperCostUsd).toBeNull();
  });
});
