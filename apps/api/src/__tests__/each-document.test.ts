import { describe, expect, it } from 'vitest';
import { runRagGraph } from '../langgraph/graph.js';
import { gateResults } from '../langgraph/eachdoc/gate.js';
import { computeYearly, toYearly } from '../langgraph/eachdoc/compute.js';
import { normaliseForQuote, quoteAppearsIn } from '../langgraph/eachdoc/verify.js';
import { MAX_CHAT_DOCUMENTS } from '../langgraph/config.js';
import {
  fakeDocument,
  foundRecord,
  harness,
  memoryDocuments,
  notStatedRecord,
  type FakeDocument,
} from '../langgraph/testing/fakes.js';

const FIELDS = [
  { name: 'notice period', meaning: 'days of notice to end the contract', unit: 'days' },
  { name: 'monthly fee', meaning: 'the recurring fee', unit: 'USD per month' },
];

function eachDocumentPlan() {
  return {
    question: 'Which of my contracts is most expensive per year?',
    searches: [],
    requiredFacts: [],
    scope: 'each_document' as const,
    wantsEveryItem: false,
    fields: FIELDS,
  };
}

function titleOf(prompt: string): string {
  return /Document: (.*)/.exec(prompt)?.[1]?.trim() ?? '';
}

function setup(docs: FakeDocument[]) {
  const documents = memoryDocuments(docs);
  const h = harness({
    retrieve: () => [],
    overrides: { documents: documents.access },
  });
  h.helper.scripts.plan = eachDocumentPlan;
  h.helper.scripts.worker = (prompt) => {
    const doc = docs.find((d) => d.title === titleOf(prompt));
    const text = doc?.passages[0]?.content ?? '';
    return {
      records: FIELDS.map((f) => foundRecord(f.name, text)),
      isAmendment: false,
      amends: [],
    };
  };
  return { ...h, documents };
}

const A = fakeDocument('Alpha Lease', 'Notice period is 30 days. Monthly fee is $100.');
const B = fakeDocument('Beta Lease', 'Notice period is 60 days. Monthly fee is $300.');
const C = fakeDocument('Gamma Lease', 'Notice period is 90 days. Monthly fee is $200.');

describe('each-document questions', () => {
  it('reads every document and fills every document by field', async () => {
    const t = setup([A, B, C]);

    const result = await runRagGraph(t.deps);

    expect(result.outcome).toBe('answered');
    expect(result.scope).toBe('each_document');
    expect(t.helper.calls.worker).toBe(3);
    expect(t.documents.reads.whole).toHaveLength(3);
    const prompt = t.answerer.requests[0]?.at(-1)?.text ?? '';
    for (const doc of [A, B, C]) {
      expect(prompt).toContain(`Contract: ${doc.title}`);
    }
    for (const field of FIELDS) {
      expect(prompt.split(`- ${field.name}:`).length - 1).toBe(3);
    }
    expect(result.documentCount).toBe(3);
  });

  it('rejects an invented quote, asks again for that field only, and keeps the good one', async () => {
    const t = setup([A, B]);
    let betaCalls = 0;
    t.helper.scripts.worker = (prompt) => {
      const doc = [A, B].find((d) => d.title === titleOf(prompt));
      const text = doc?.passages[0]?.content ?? '';
      if (doc === B) {
        betaCalls += 1;
        if (betaCalls === 1) {
          return {
            records: [
              foundRecord('notice period', 'Notice period is 60 days.'),
              foundRecord('monthly fee', 'The fee is a lovely $5 per month'),
            ],
            isAmendment: false,
            amends: [],
          };
        }
        // The retry asks only for the field that failed.
        expect(prompt).toContain('monthly fee');
        expect(prompt).not.toContain('1. notice period');
        return {
          records: [foundRecord('monthly fee', 'Monthly fee is $300.')],
          isAmendment: false,
          amends: [],
        };
      }
      return { records: FIELDS.map((f) => foundRecord(f.name, text)), isAmendment: false, amends: [] };
    };

    const result = await runRagGraph(t.deps);

    expect(result.workerRetries).toBe(1);
    expect(betaCalls).toBe(2);
    const prompt = t.answerer.requests[0]?.at(-1)?.text ?? '';
    expect(prompt).toContain('Monthly fee is $300.');
    expect(prompt).not.toContain('lovely');
  });

  it('marks a field unclear, never empty, when the retry is still invalid', async () => {
    const t = setup([A]);
    t.helper.scripts.worker = () => ({
      records: [foundRecord('notice period', 'made up words')],
      isAmendment: false,
      amends: [],
    });

    await runRagGraph(t.deps);

    expect(t.helper.calls.worker).toBe(2);
    const prompt = t.answerer.requests[0]?.at(-1)?.text ?? '';
    expect(prompt).toContain('- notice period: could not be read');
    expect(prompt).toContain('- monthly fee: could not be read');
    expect(prompt).not.toContain('made up words');
  });

  it('asks again when a field has no record at all', async () => {
    const t = setup([A]);
    t.helper.scripts.worker = (_prompt, round) => ({
      records:
        round === 1
          ? [foundRecord('notice period', 'Notice period is 30 days.')]
          : [notStatedRecord('monthly fee')],
      isAmendment: false,
      amends: [],
    });

    const result = await runRagGraph(t.deps);

    expect(result.workerRetries).toBe(1);
    const prompt = t.answerer.requests[0]?.at(-1)?.text ?? '';
    expect(prompt).toContain('- monthly fee: not stated');
  });

  it('links an amendment to its base document and does not count it as a contract', async () => {
    const amendment = fakeDocument('Alpha Lease Amendment 1', 'The notice period is changed to 45 days from 1 March.');
    const t = setup([A, B, amendment]);
    const base = t.helper.scripts.worker;
    t.helper.scripts.worker = (prompt, round) => {
      if (titleOf(prompt) === amendment.title) {
        return {
          records: [foundRecord('notice period', 'changed to 45 days'), notStatedRecord('monthly fee')],
          isAmendment: true,
          amends: [{ targetDocument: 'Alpha Lease', clause: 'notice period', effect: '45 days', from: '1 March' }],
        };
      }
      return base ? base(prompt, round) : {};
    };

    const result = await runRagGraph(t.deps);

    const prompt = t.answerer.requests[0]?.at(-1)?.text ?? '';
    expect(prompt).toContain('Contract: Alpha Lease (with 1 amendment)');
    expect(prompt).toContain('Amendment document: Alpha Lease Amendment 1');
    expect(prompt).not.toContain('Contract: Alpha Lease Amendment 1');
    expect(prompt).toContain('(from 1 March)');
    expect((prompt.match(/^Contract: /gm) ?? []).length).toBe(2);
    expect(result.outcome).toBe('answered');
  });

  it('keeps going when one worker fails', async () => {
    const t = setup([A, B, C]);
    const base = t.helper.scripts.worker;
    t.helper.scripts.worker = (prompt, round) => {
      if (titleOf(prompt) === B.title) {
        throw new Error('model down');
      }
      return base ? base(prompt, round) : {};
    };

    const result = await runRagGraph(t.deps);

    expect(result.outcome).toBe('answered');
    const prompt = t.answerer.requests[0]?.at(-1)?.text ?? '';
    expect(prompt).toContain('Contract: Beta Lease');
    expect(prompt).toContain('could not be read');
    expect(prompt).toContain('Contract: Gamma Lease');
  });

  it('converts to yearly values, ranks and sums in code, and gives them as facts', async () => {
    const monthly = fakeDocument('Monthly Co', 'Fee is $100 monthly.');
    const quarterly = fakeDocument('Quarterly Co', 'Fee is $300 quarterly.');
    const yearly = fakeDocument('Yearly Co', 'Fee is $1,000 yearly.');
    const t = setup([monthly, quarterly, yearly]);
    t.helper.scripts.worker = (prompt) => {
      const doc = [monthly, quarterly, yearly].find((d) => d.title === titleOf(prompt));
      const text = doc?.passages[0]?.content ?? '';
      const period = doc === monthly ? 'month' : doc === quarterly ? 'quarter' : 'year';
      const amount = doc === monthly ? 100 : doc === quarterly ? 300 : 1000;
      return {
        records: [
          notStatedRecord('notice period'),
          foundRecord('monthly fee', text, { hasNumber: true, amount, currency: 'USD', period }),
        ],
        isAmendment: false,
        amends: [],
      };
    };

    await runRagGraph(t.deps);

    const prompt = t.answerer.requests[0]?.at(-1)?.text ?? '';
    expect(prompt).toContain('1. Monthly Co: 1200');
    expect(prompt).toContain('2. Quarterly Co: 1200');
    expect(prompt).toContain('3. Yearly Co: 1000');
    expect(prompt).toContain('Total of these 3: 3400');
  });

  it('does not start in a chat turn above the document limit', async () => {
    const many = Array.from({ length: MAX_CHAT_DOCUMENTS + 1 }, (_, i) =>
      fakeDocument(`Doc ${i}`, `Text ${i}`)
    );
    const t = setup(many);

    const result = await runRagGraph(t.deps);

    expect(result.outcome).toBe('needs_job');
    expect(result.documentCount).toBe(MAX_CHAT_DOCUMENTS + 1);
    expect(t.helper.calls.worker).toBeUndefined();
    expect(t.answerer.requests).toHaveLength(0);
  });

  it('abstains when there are no documents', async () => {
    const t = setup([]);
    const result = await runRagGraph(t.deps);
    expect(result.outcome).toBe('abstained');
  });

  it('searches inside a large document per field instead of reading it whole', async () => {
    const large = fakeDocument('Huge Lease', 'Notice period is 30 days. Monthly fee is $100.', 20_000);
    const t = setup([large]);

    await runRagGraph(t.deps);

    expect(t.documents.reads.whole).toEqual([]);
    expect(t.documents.reads.searched).toEqual([large.documentId]);
    expect(t.documents.reads.searchQueries[0]?.length).toBe(FIELDS.length + 1);
  });

  it('runs workers with limited concurrency', async () => {
    const docs = Array.from({ length: 12 }, (_, i) => fakeDocument(`Doc ${i}`, `Notice period is ${i} days. Monthly fee is $${i}.`));
    const t = setup(docs);
    let running = 0;
    let peak = 0;
    const original = t.helper.callStructured.bind(t.helper);
    t.helper.callStructured = async (call) => {
      if (call.name !== 'worker') {
        return original(call);
      }
      running += 1;
      peak = Math.max(peak, running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running -= 1;
      return original(call);
    };

    await runRagGraph(t.deps);

    expect(peak).toBeGreaterThan(1);
    expect(peak).toBeLessThanOrEqual(4);
  });
});

describe('each-document code checks', () => {
  it('normalises whitespace, markdown and commas when matching a quote', () => {
    expect(normaliseForQuote('**Fee:**  $1,000\n yearly')).toBe('fee: $1000 yearly');
    expect(quoteAppearsIn('fee is $1000', 'The **fee is $1,000** per year')).toBe(true);
    expect(quoteAppearsIn('fee is $2000', 'The fee is $1,000')).toBe(false);
    expect(quoteAppearsIn('', 'anything')).toBe(false);
  });

  it('converts periods to a year and leaves out what cannot be summed', () => {
    expect(toYearly(100, 'month')).toBe(1200);
    expect(toYearly(50, 'quarter')).toBe(200);
    expect(toYearly(7, 'one_time')).toBeNull();
    const document = (title: string, amount: number, currency: string) => ({
      base: {
        documentId: title,
        title,
        isAmendment: false,
        amends: [],
        attempts: 1,
        failed: false,
        records: [
          {
            field: 'fee',
            status: 'found' as const,
            value: '',
            quote: 'q',
            chunkId: 'c',
            conditions: '',
            effectiveDate: '',
            note: '',
            numeric: { amount, currency, period: 'month' as const },
          },
        ],
      },
      amendments: [],
    });
    const out = computeYearly(
      [{ name: 'fee', meaning: '', unit: '' }],
      [document('A', 10, 'USD'), document('B', 20, 'USD'), document('C', 5, 'EUR')]
    );
    expect(out[0]?.total).toBe(360);
    expect(out[0]?.ranking.map((l) => l.title)).toEqual(['B', 'A']);
    expect(out[0]?.excluded[0]).toContain('C');
  });

  it('fills a missing record with "unclear" rather than leaving a gap', () => {
    const gate = gateResults(
      [{ documentId: 'd1', title: 'One', tokenCount: 10 }],
      FIELDS,
      []
    );
    expect(gate.filledByGate).toBe(2);
    expect(gate.groups[0]?.base.records.map((r) => r.status)).toEqual(['unclear', 'unclear']);
  });
});
