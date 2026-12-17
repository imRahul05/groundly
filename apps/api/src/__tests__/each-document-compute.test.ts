import { describe, expect, it } from 'vitest';
import { calculateFromDocument, evaluate, numbersIn } from '../langgraph/eachdoc/calc.js';
import { computeFields, formatComputations } from '../langgraph/eachdoc/compute.js';
import { gateResults } from '../langgraph/eachdoc/gate.js';
import { endOfTerm, datesIn } from '../langgraph/eachdoc/dates.js';
import { displayName, makeNamer } from '../langgraph/eachdoc/names.js';
import { lookOutputSchema, workerOutputSchema, type DocumentResult, type FieldRecord } from '../langgraph/eachdoc/schemas.js';
import { runRagGraph } from '../langgraph/graph.js';
import {
  fakeDocument,
  foundRecord,
  harness,
  memoryDocuments,
  notStatedRecord,
  workerOutput,
} from '../langgraph/testing/fakes.js';

const LIMIT = { name: 'liability cap', meaning: 'the cap', unit: 'USD', alsoCalled: ['limit of liability'] };
const FIELDS = [LIMIT];

function record(over: Partial<FieldRecord>): FieldRecord {
  return {
    field: 'liability cap', status: 'found', value: 'v', quote: 'q', chunkId: 'c',
    conditions: '', effectiveDate: '', computed: null, isoDate: '', note: '', ...over,
  };
}

function result(title: string, records: FieldRecord[], over: Partial<DocumentResult> = {}): DocumentResult {
  return {
    documentId: title, title, ownTitle: '', parties: [], records, isAmendment: false,
    amends: [], attempts: 1, failed: false, ...over,
  };
}

describe('safe calculation', () => {
  it('evaluates + - * / and brackets, and refuses anything else', () => {
    expect(evaluate('1200 * 8 * 12')?.value).toBe(115200);
    expect(evaluate('(5 + 3) * 2 - 6 / 3')?.value).toBe(14);
    expect(evaluate('1,20,000 * 2')?.value).toBe(240000);
    for (const bad of ['process.exit()', '2 ** 3', '1 / 0', 'abc', '', '(1 + 2', '1 +']) {
      expect(evaluate(bad), bad).toBeNull();
    }
  });

  it('finds numbers written as digits, lakh, crore and words', () => {
    expect(numbersIn('Rs. 5,00,000 and 2.5 crore')).toEqual(expect.arrayContaining([500000, 25000000]));
    expect(numbersIn('five lakh rupees')).toContain(500000);
    expect(numbersIn('twenty five seats')).toContain(25);
    expect(numbersIn('one hundred and twenty days')).toContain(120);
  });

  it('accepts numbers from the document or the allowed list, and rejects others', () => {
    const text = 'Price per seat is 1,200. The licence covers eight seats.';
    expect(calculateFromDocument('1200 * 8 * 12', text)).toEqual({ ok: true, value: 115200 });
    expect(calculateFromDocument('500000 * 2', 'Cover is 5 lakh').ok).toBe(true);
    const stray = calculateFromDocument('1200 * 9', text);
    expect(stray.ok).toBe(false);
    expect(stray.ok ? '' : stray.reason).toContain('9');
  });
});

describe('ranking and totals in code', () => {
  it('ranks and totals amounts that do not recur, and ranks dates', () => {
    const groups = [
      { base: result('A', [record({ computed: 500000 })]), amendments: [] },
      { base: result('B', [record({ computed: 2500000 })]), amendments: [] },
      { base: result('C', [record({ status: 'not_stated', value: '' })]), amendments: [] },
      { base: result('D', [record({ value: 'unlimited' })]), amendments: [] },
    ];
    const [c] = computeFields(FIELDS, groups);
    expect(c?.ranking.map((l) => l.name)).toEqual(['B', 'A']);
    expect(c?.total).toBe(3000000);
    expect(c?.excluded.join(' ')).toContain('C: not stated');
    expect(c?.uncovered).toEqual([{ name: 'D', value: 'unlimited' }]);

    const dateGroups = ['2025-03-01', '2024-01-15'].map((isoDate, i) => ({
      base: result(`T${i}`, [record({ isoDate })]),
      amendments: [],
    }));
    const [d] = computeFields(FIELDS, dateGroups);
    expect(d?.dates.map((x) => x.date)).toEqual(['2024-01-15', '2025-03-01']);
  });

  it('keeps the base value and shows the amended value and the total with it applied', () => {
    const base = result('A', [record({ computed: 100 })]);
    const amendment = result('A side', [record({ computed: 150, effectiveDate: '1 April 2025' })], { isAmendment: true });
    const untouched = result('B side', [record({ status: 'not_stated', value: '' })], { isAmendment: true });
    const other = result('B', [record({ computed: 50 })]);
    const [c] = computeFields(FIELDS, [
      { base, amendments: [amendment] },
      { base: other, amendments: [untouched] },
    ]);
    expect(c?.total).toBe(150);
    expect(c?.amended).toEqual([{ name: 'A', base: 100, amended: 150, from: '1 April 2025' }]);
    expect(c?.amendedTotal).toBe(200);
    const text = formatComputations(c ? [c] : []);
    expect(text).toContain('A: 100 -> 150 (from 1 April 2025)');
    expect(text).toContain('Total with amendments applied: 200');
    expect(text).not.toContain('B: 50 ->');
  });
});

describe('naming and linking', () => {
  it('names a contract by its own title and parties, else its file name', () => {
    expect(displayName(result('f1.pdf', [], { ownTitle: 'Master Services Agreement', parties: ['Acme Ltd', 'Zeta Corp'] })))
      .toBe('Master Services Agreement (Acme Ltd and Zeta Corp)');
    expect(displayName(result('f2.pdf', []))).toBe('f2.pdf');
  });

  const msa = (file: string, party: string) =>
    result(file, [], { ownTitle: 'Master Services Agreement', parties: [party, 'Zeta Corp'] });

  it('links by distinctive words in the parties when the file name says nothing', () => {
    const docs = [msa('scan_001.pdf', 'Acme Ltd'), msa('scan_002.pdf', 'Borealis Ltd')];
    const side = result('scan_003.pdf', [], {
      isAmendment: true,
      amends: [{ targetDocument: 'Master Services Agreement between Borealis Ltd and Zeta Corp', clause: 'fees', effect: 'x', from: '' }],
    });
    expect(bestMatchOf(docs, side)?.title).toBe('scan_002.pdf');
  });

  it('leaves an amendment unlinked when two contracts tie', () => {
    const docs = [msa('scan_001.pdf', 'Acme Ltd'), msa('scan_002.pdf', 'Acme Ltd')];
    const side = result('scan_003.pdf', [], {
      isAmendment: true,
      amends: [{ targetDocument: 'Master Services Agreement with Acme Ltd', clause: 'fees', effect: 'x', from: '' }],
    });
    expect(bestMatchOf(docs, side)).toBeNull();
  });

  function bestMatchOf(docs: DocumentResult[], side: DocumentResult): DocumentResult | null {
    const gate = gateResults(
      [...docs, side].map((d) => ({ documentId: d.documentId, title: d.title, tokenCount: 10 })),
      [],
      [...docs, side]
    );
    return gate.groups.find((g) => g.amendments.length > 0)?.base ?? null;
  }
});

describe('worker second look and checked calculations (graph)', () => {
  function setup(content: string) {
    const doc = fakeDocument('Lease', content);
    const documents = memoryDocuments([doc]);
    const h = harness({ retrieve: () => [], overrides: { documents: documents.access } });
    h.helper.scripts.plan = () => ({
      question: 'q', searches: [], requiredFacts: [], scope: 'each_document', wantsEveryItem: false, aboutDocuments: false,
      fields: FIELDS,
    });
    return { doc, h };
  }

  it('shows the other names, and the chosen model looks again only at not-stated fields', async () => {
    const { h } = setup('Either party may end this deal on prior written notice of 90 days.');
    h.helper.scripts.worker = () => workerOutput([notStatedRecord('liability cap')]);
    h.looker.scripts.look = () => ({ records: [foundRecord('liability cap', 'prior written notice of 90 days')] });

    const result = await runRagGraph(h.deps);

    expect(h.helper.calls.worker).toBe(1);
    expect(h.looker.calls.look).toBe(1);
    expect(h.helper.prompts.worker?.[0]).toContain('limit of liability');
    expect(h.looker.prompts.look?.[0]).toContain('limit of liability');
    const system = h.looker.systems.look?.[0] ?? '';
    expect(system).toContain('start date plus a length settles an end date');
    expect(system).toContain('clause headings that name the subject in other words');
    expect(system).toContain('Never infer from what is usual');
    expect(result.secondLooks).toBe(1);
    expect(result.secondLookFinds).toBe(1);
    expect(h.answerer.requests[0]?.at(-1)?.text).toContain('prior written notice of 90 days');
  });

  it('books the second look at the answer model\'s price, not the helper\'s', async () => {
    const { h } = setup('Either party may end this deal on prior written notice of 90 days.');
    h.helper.scripts.worker = () => workerOutput([notStatedRecord('liability cap')]);
    h.looker.scripts.look = () => ({ records: [notStatedRecord('liability cap')] });
    await runRagGraph(h.deps);
    const look = h.deps.ledger.calls.find((c) => c.role === 'look');
    expect(look?.modelId).toBe(h.looker.modelId);
    expect(look?.modelId).not.toBe(h.helper.modelId);
    expect(h.deps.ledger.totals().lookCalls).toBe(1);
  });

  it('keeps "not stated" when the second look only invents a quote', async () => {
    const { h } = setup('This lease has a rent clause only.');
    h.helper.scripts.worker = () => workerOutput([notStatedRecord('liability cap')]);
    h.looker.scripts.look = () => ({ records: [foundRecord('liability cap', 'liability is capped at ten million')] });

    await runRagGraph(h.deps);

    expect(h.helper.calls.worker).toBe(1);
    expect(h.looker.calls.look).toBe(1);
    const text = h.answerer.requests[0]?.at(-1)?.text ?? '';
    expect(text).toContain('liability cap: not stated');
    expect(text).not.toContain('could not be read');
  });

  it('uses a much smaller form for the second look, with the quote before the value', () => {
    const first = Object.keys(workerOutputSchema.shape.records.element.shape);
    const look = Object.keys(lookOutputSchema.shape.records.element.shape);
    expect(look.length).toBeLessThan(first.length);
    expect(look).not.toContain('conditions');
    expect(first.indexOf('quote')).toBeLessThan(first.indexOf('value'));
    expect(look.indexOf('quote')).toBeLessThan(look.indexOf('value'));
  });

  it('does not look twice at an amendment', async () => {
    const { h } = setup('This side letter changes the fees.');
    h.helper.scripts.worker = () =>
      workerOutput([notStatedRecord('liability cap')], { isAmendment: true });
    await runRagGraph(h.deps);
    expect(h.helper.calls.worker).toBe(1);
    expect(h.looker.calls.look ?? 0).toBe(0);
  });

  it('drops a number that is not in the document and says it was not computed', async () => {
    const { h } = setup('Cover is 5 lakh per claim. Eight seats are licensed.');
    h.helper.scripts.worker = () =>
      workerOutput([foundRecord('liability cap', 'Cover is 5 lakh per claim', { calculation: '500000 * 9' })]);

    await runRagGraph(h.deps);

    const text = h.answerer.requests[0]?.at(-1)?.text ?? '';
    expect(text).toContain('not computed: the number 9 is not in the document');
    expect(text).toContain('Cover is 5 lakh per claim');
    expect(text).not.toContain('computed exactly');
  });

  it('computes a lakh amount in code', async () => {
    const { h } = setup('Cover is 5 lakh per claim.');
    h.helper.scripts.worker = () =>
      workerOutput([foundRecord('liability cap', 'Cover is 5 lakh per claim', { calculation: '5 * 100000' })]);
    await runRagGraph(h.deps);
    expect(h.answerer.requests[0]?.at(-1)?.text).toContain('Lease: 500000');
  });

  it('uses the document\'s own title and parties in the matrix', async () => {
    const { h } = setup('Cover is 5 lakh per claim.');
    h.helper.scripts.worker = () =>
      workerOutput([foundRecord('liability cap', 'Cover is 5 lakh per claim')], {
        ownTitle: 'Master Services Agreement', parties: ['Acme Ltd', 'Zeta Corp'],
      });
    await runRagGraph(h.deps);
    const text = h.answerer.requests[0]?.at(-1)?.text ?? '';
    expect(text).toContain('Contract: Master Services Agreement (Acme Ltd and Zeta Corp)');
    expect(h.answerer.systems[0]).toContain('ONE short line');
  });
});

describe('planner scope and settling rules', () => {
  function planned(opts: { scope: 'focused' | 'each_document'; about: boolean; every: boolean; titles: number }) {
    const docs = Array.from({ length: opts.titles }, (_, i) => fakeDocument(`Doc ${i}`, `Cash only ${i}.`));
    const documents = memoryDocuments(docs);
    const h = harness({
      retrieve: () => [],
      overrides: { documents: documents.access, documentTitles: docs.map((d) => d.title) },
    });
    h.helper.scripts.plan = () => ({
      question: 'Which documents do not mention card payments?', searches: [], requiredFacts: [],
      scope: opts.scope, aboutDocuments: opts.about, wantsEveryItem: opts.every, fields: FIELDS,
    });
    h.helper.scripts.worker = () => workerOutput([notStatedRecord('liability cap')]);
    return h;
  }

  it('reads document by document when the planner says the question is about the documents as units', async () => {
    const r = await runRagGraph(planned({ scope: 'focused', about: true, every: true, titles: 4 }).deps);
    expect(r.scope).toBe('each_document');
  });

  it('stays focused for 3 or fewer documents, or when it is not about documents as units', async () => {
    expect((await runRagGraph(planned({ scope: 'focused', about: true, every: true, titles: 3 }).deps)).scope).toBe('focused');
    expect((await runRagGraph(planned({ scope: 'focused', about: false, every: true, titles: 6 }).deps)).scope).toBe('focused');
    expect((await runRagGraph(planned({ scope: 'each_document', about: true, every: false, titles: 2 }).deps)).scope).toBe('each_document');
  });

  it('tells the worker, in the first read and the second look, that a settling rule counts as found', async () => {
    const h = planned({ scope: 'each_document', about: true, every: false, titles: 1 });
    await runRagGraph(h.deps);
    expect(h.helper.systems.worker?.[0]).toContain('payment is accepted in cash only');
    expect(h.helper.systems.worker?.[0]).toContain('including zero, none or no');
    expect(h.looker.systems.look?.[0]).toContain('payment is accepted in cash only');
    expect(h.looker.systems.look?.[0]).toContain('including zero, none or no');
  });

  it('asks the writer for "not applicable" when the parent item is absent', async () => {
    const h = planned({ scope: 'each_document', about: true, every: false, titles: 1 });
    await runRagGraph(h.deps);
    expect(h.answerer.systems[0]).toContain('not applicable');
  });
});

describe('partial lists, term end dates and names', () => {
  it('labels a list PARTIAL when a document states the field without a computed value', () => {
    const groups = [
      { base: result('A', [record({ isoDate: '2026-04-30' })]), amendments: [] },
      { base: result('B', [record({ value: 'from 1 May 2025 for 3 years' })]), amendments: [] },
      { base: result('C', [record({ status: 'not_stated', value: '' })]), amendments: [] },
    ];
    const items = computeFields(FIELDS, groups);
    expect(items[0]?.statedCount).toBe(2);
    const text = formatComputations(items);
    expect(text).toContain('PARTIAL, covers 1 of 2 documents that state it');
    expect(text).toContain('B: from 1 May 2025 for 3 years');
    expect(text).not.toContain('computed exactly');
    expect(text).not.toContain('Total of these');
  });

  it('says "computed exactly" only when every document that states the field is covered', () => {
    const groups = [
      { base: result('A', [record({ computed: 5 })]), amendments: [] },
      { base: result('B', [record({ computed: 7 })]), amendments: [] },
      { base: result('C', [record({ status: 'not_stated', value: '' })]), amendments: [] },
    ];
    const text = formatComputations(computeFields(FIELDS, groups));
    expect(text).toContain('computed exactly');
    expect(text).toContain('Total of these 2: 12');
  });

  it('works out the last day of a term, with month ends and leap years', () => {
    expect(endOfTerm('2025-05-01', 12, 0)).toBe('2026-04-30');
    expect(endOfTerm('2025-01-31', 1, 0)).toBe('2025-02-27');
    expect(endOfTerm('2024-01-31', 1, 0)).toBe('2024-02-28');
    expect(endOfTerm('2024-02-29', 12, 0)).toBe('2025-02-27');
    expect(endOfTerm('2025-05-01', 0, 30)).toBe('2025-05-30');
    expect(endOfTerm('2025-05-01', 0, 0)).toBeNull();
  });

  it('reads dates written in several ways', () => {
    const found = datesIn('Starts on 1st May 2025, signed May 3, 2025, ends 31/12/2026 or 2027-01-15.');
    for (const d of ['2025-05-01', '2025-05-03', '2026-12-31', '2027-01-15']) {
      expect(found.has(d), d).toBe(true);
    }
  });

  function termSetup(content: string, out: { dateFrom: string; addMonths: number; addDays: number }) {
    const doc = fakeDocument('Lease', content);
    const documents = memoryDocuments([doc]);
    const h = harness({ retrieve: () => [], overrides: { documents: documents.access } });
    h.helper.scripts.plan = () => ({
      question: 'q', searches: [], requiredFacts: [], scope: 'each_document', aboutDocuments: true,
      wantsEveryItem: false, fields: [{ name: 'end date', meaning: 'when it ends', unit: 'date', alsoCalled: [] }],
    });
    h.helper.scripts.worker = () =>
      workerOutput([foundRecord('end date', 'for 12 months from 1 May 2025', out)]);
    return h;
  }

  it('lets code compute an end date when start and length are both in the document', async () => {
    const h = termSetup('The term is for 12 months from 1 May 2025.', { dateFrom: '2025-05-01', addMonths: 12, addDays: 0 });
    await runRagGraph(h.deps);
    expect(h.answerer.requests[0]?.at(-1)?.text).toContain('Lease: 2026-04-30');
  });

  it('refuses an end date whose start or length is not in the document', async () => {
    const wrongStart = termSetup('The term is for 12 months from 1 May 2025.', { dateFrom: '2025-06-01', addMonths: 12, addDays: 0 });
    await runRagGraph(wrongStart.deps);
    const text = wrongStart.answerer.requests[0]?.at(-1)?.text ?? '';
    expect(text).toContain('not computed: the start date 2025-06-01 is not in the document');
    expect(text).toContain('PARTIAL');

    const wrongLength = termSetup('The term is for 12 months from 1 May 2025.', { dateFrom: '2025-05-01', addMonths: 18, addDays: 0 });
    await runRagGraph(wrongLength.deps);
    expect(wrongLength.answerer.requests[0]?.at(-1)?.text).toContain('the length of 18 months is not in the document');
  });

  it('leaves a party that is in most documents out of the name', () => {
    const doc = (file: string, other: string) =>
      result(file, [], { ownTitle: 'Storage Agreement', parties: ['Acme Cold Stores Limited', other] });
    const docs = [doc('a', 'Beta Ltd'), doc('b', 'Gamma Ltd'), doc('c', 'Delta Ltd'), result('d', [], { ownTitle: 'Storage Agreement', parties: ['Other Co'] })];
    const name = makeNamer(docs);
    expect(name(docs[0] as DocumentResult)).toBe('Storage Agreement (Beta Ltd)');
    expect(name(docs[3] as DocumentResult)).toBe('Storage Agreement (Other Co)');
    expect(displayName(docs[0] as DocumentResult)).toContain('Acme Cold Stores Limited');
  });

  it('tells planner and worker to keep "stated" apart from "billed"', async () => {
    const h = termSetup('Fees apply.', { dateFrom: '', addMonths: 0, addDays: 0 });
    await runRagGraph(h.deps);
    expect(h.helper.systems.worker?.[0]).toContain('how it is billed or paid');
    expect(h.helper.systems.plan?.[0]).toContain('how it is billed or paid');
  });
});
