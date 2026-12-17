import { describe, expect, it } from 'vitest';
import { runRagGraph } from '../langgraph/graph.js';
import { gateResults } from '../langgraph/eachdoc/gate.js';
import { computeFields } from '../langgraph/eachdoc/compute.js';
import { calculateFromDocument, evaluate, numbersIn } from '../langgraph/eachdoc/calc.js';
import { bestMatch } from '../langgraph/eachdoc/names.js';
import { normaliseForQuote, quoteAppearsIn } from '../langgraph/eachdoc/verify.js';
import { MAX_CHAT_DOCUMENTS } from '../langgraph/config.js';
import {
  fakeDocument,
  foundRecord,
  harness,
  memoryDocuments,
  notStatedRecord,
  workerOutput,
  type FakeDocument,
} from '../langgraph/testing/fakes.js';

const FIELDS = [
  { name: 'notice period', meaning: 'days of notice to end the contract', unit: 'days', alsoCalled: ['termination notice', 'cure period'] },
  { name: 'monthly fee', meaning: 'the recurring fee', unit: 'USD per month', alsoCalled: [] },
];

function eachDocumentPlan() {
  return {
    action: 'retrieve' as const,
    reply: '',
    question: 'Which of my contracts is most expensive per year?',
    searches: [],
    requiredFacts: [],
    scope: 'each_document' as const,
    wantsEveryItem: false, aboutDocuments: false,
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
    return workerOutput(FIELDS.map((f) => foundRecord(f.name, text)));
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
    expect(t.looker.calls.look ?? 0).toBe(0);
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

  const lookOut = (...records: object[]) => ({ records });

  it('rejects an invented quote, then the chosen model re-reads only that field', async () => {
    const t = setup([A, B]);
    t.helper.scripts.worker = (prompt) => {
      const doc = [A, B].find((d) => d.title === titleOf(prompt));
      const text = doc?.passages[0]?.content ?? '';
      if (doc === B) {
        return workerOutput([
          foundRecord('notice period', 'Notice period is 60 days.'),
          foundRecord('monthly fee', 'The fee is a lovely $5 per month'),
        ]);
      }
      return workerOutput(FIELDS.map((f) => foundRecord(f.name, text)));
    };
    t.looker.scripts.look = (prompt) => {
      expect(prompt).toContain('monthly fee');
      expect(prompt).not.toContain('1. notice period');
      return lookOut(foundRecord('monthly fee', 'Monthly fee is $300.'));
    };

    const result = await runRagGraph(t.deps);

    expect(t.helper.calls.worker).toBe(2);
    expect(t.looker.calls.look).toBe(1);
    expect(result.secondLooks).toBe(1);
    expect(result.secondLookFinds).toBe(1);
    const prompt = t.answerer.requests[0]?.at(-1)?.text ?? '';
    expect(prompt).toContain('Monthly fee is $300.');
    expect(prompt).not.toContain('lovely');
  });

  it('marks a field unclear, never empty, when the second look is invalid too', async () => {
    const t = setup([A]);
    t.helper.scripts.worker = () => workerOutput([foundRecord('notice period', 'made up words')]);
    t.looker.scripts.look = () => lookOut(foundRecord('notice period', 'more made up words'));

    await runRagGraph(t.deps);

    // Two calls at most for a document: one first read, one second look.
    expect(t.helper.calls.worker).toBe(1);
    expect(t.looker.calls.look).toBe(1);
    const prompt = t.answerer.requests[0]?.at(-1)?.text ?? '';
    expect(prompt).toContain('- notice period: could not be read');
    expect(prompt).toContain('- monthly fee: could not be read');
    expect(prompt).not.toContain('made up words');
  });

  it('looks again when a field has no record at all, and a verified "not stated" is kept', async () => {
    const t = setup([A]);
    t.helper.scripts.worker = () => workerOutput([foundRecord('notice period', 'Notice period is 30 days.')]);
    t.looker.scripts.look = () => lookOut(notStatedRecord('monthly fee'));

    const result = await runRagGraph(t.deps);

    expect(result.secondLooks).toBe(1);
    expect(result.secondLookFinds).toBe(0);
    expect(t.answerer.requests[0]?.at(-1)?.text).toContain('- monthly fee: not stated');
  });

  describe('when no document at all has a field', () => {
    const many = Array.from({ length: 8 }, (_, i) => fakeDocument(`Many ${i}`, `Monthly fee is $${i}.`));
    function absent() {
      const t = setup(many);
      t.helper.scripts.worker = (prompt) => {
        const text = many.find((d) => d.title === titleOf(prompt))?.passages[0]?.content ?? '';
        return workerOutput([notStatedRecord('notice period'), foundRecord('monthly fee', text)]);
      };
      return t;
    }

    it('re-checks only 3 documents, so "nobody mentions it" stays cheap', async () => {
      const t = absent();
      t.looker.scripts.look = () => lookOut(notStatedRecord('notice period'));
      const result = await runRagGraph(t.deps);
      expect(t.looker.calls.look).toBe(3);
      expect(result.secondLooks).toBe(3);
      expect(result.secondLookFinds).toBe(0);
    });

    it('re-checks the rest when one of those 3 finds it', async () => {
      const t = absent();
      let calls = 0;
      t.looker.scripts.look = (prompt) => {
        calls += 1;
        const title = titleOf(prompt);
        return title === 'Many 0'
          ? lookOut(foundRecord('notice period', 'Monthly fee is $0.'))
          : lookOut(notStatedRecord('notice period'));
      };
      const result = await runRagGraph(t.deps);
      expect(calls).toBe(8);
      expect(result.secondLookFinds).toBe(1);
    });

    it('looks at every document that has the field in some other document', async () => {
      const t = absent();
      const base = t.helper.scripts.worker;
      t.helper.scripts.worker = (prompt, round) =>
        titleOf(prompt) === 'Many 7'
          ? workerOutput([foundRecord('notice period', 'Monthly fee is $7.'), foundRecord('monthly fee', 'Monthly fee is $7.')])
          : (base?.(prompt, round) ?? {});
      t.looker.scripts.look = () => lookOut(notStatedRecord('notice period'));
      await runRagGraph(t.deps);
      expect(t.looker.calls.look).toBe(7);
    });
  });

  it('links an amendment to its base document and does not count it as a contract', async () => {
    const amendment = fakeDocument('Alpha Lease Amendment 1', 'The notice period is changed to 45 days from 1 March.');
    const t = setup([A, B, amendment]);
    const base = t.helper.scripts.worker;
    t.helper.scripts.worker = (prompt, round) => {
      if (titleOf(prompt) === amendment.title) {
        return {
          records: [foundRecord('notice period', 'changed to 45 days'), notStatedRecord('monthly fee')],
          isAmendment: true, ownTitle: '', parties: [],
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
      const calculation = doc === monthly ? '100 * 12' : doc === quarterly ? '300 * 4' : '1,000';
      return {
        records: [
          notStatedRecord('notice period'),
          foundRecord('monthly fee', text, { calculation }),
        ],
        isAmendment: false, ownTitle: '', parties: [],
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

    expect(result.outcome).toBe('too_many_documents');
    expect(result.documentCount).toBe(MAX_CHAT_DOCUMENTS + 1);
    expect(result.reply).toContain(`${MAX_CHAT_DOCUMENTS + 1} documents`);
    expect(result.reply).toContain(`at most ${MAX_CHAT_DOCUMENTS}`);
    expect(result.reply.toLowerCase()).not.toContain('job');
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
