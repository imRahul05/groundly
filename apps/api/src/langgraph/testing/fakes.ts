import { randomUUID } from 'node:crypto';
import type { ModelMessage } from 'ai';
import type { z } from 'zod';
import {
  CHUNK_TYPES,
  CONFIDENCE_LEVELS,
  MODEL_IDS,
  type CitationItem,
  type ConfidenceLevel,
  type TraceStep,
} from '@groundly/shared';
import type { RagGraphDeps } from '../context.js';
import { UsageLedger } from '../ledger.js';
import {
  NO_USAGE,
  type AnswerModel,
  type AnswerResult,
  type DocumentAccess,
  type HelperModel,
  type ModelUsage,
  type RetrievalResult,
  type StructuredCall,
  type StructuredResult,
} from '../ports.js';

export const HELPER_ID = MODEL_IDS.GOOGLE_GEMINI_3_5_LITE;
export const ANSWER_ID = MODEL_IDS.GOOGLE_HYDROGEN;
export const HELPER_USAGE: ModelUsage = {
  inputTokens: 1_000,
  outputTokens: 50,
  reasoningTokens: 0,
  cachedInputTokens: 0,
};
export const ANSWER_USAGE: ModelUsage = {
  inputTokens: 4_000,
  outputTokens: 700,
  reasoningTokens: 300,
  cachedInputTokens: 1_500,
};

let counter = 0;
export function passage(
  content: string,
  extra: Partial<CitationItem> = {}
): CitationItem {
  counter += 1;
  return {
    index: counter,
    chunkId: `chunk-${counter}`,
    documentId: 'doc-1',
    documentTitle: 'Contract',
    versionNumber: 1,
    pageNumber: 1,
    sectionPath: 'Terms > Fees',
    chunkType: CHUNK_TYPES.TEXT,
    excerpt: content.slice(0, 40),
    content,
    semanticScore: 0.7,
    lexicalScore: 0.2,
    rrfScore: 0.03,
    ...extra,
  };
}

/**
 * Answers helper calls from per-role scripts, validating every scripted
 * output against the real schema. A script receives the call's prompt and
 * how many times that role has been called.
 */
export class FakeHelper implements HelperModel {
  modelId: string = HELPER_ID;
  calls: Record<string, number> = {};
  prompts: Record<string, string[]> = {};
  systems: Record<string, string[]> = {};
  scripts: Record<string, (prompt: string, round: number) => object> = {};
  failing = new Set<string>();

  async callStructured<S extends z.ZodType>(
    call: StructuredCall<S>
  ): Promise<StructuredResult<z.infer<S>>> {
    this.calls[call.name] = (this.calls[call.name] ?? 0) + 1;
    (this.prompts[call.name] ??= []).push(call.prompt);
    (this.systems[call.name] ??= []).push(call.system);
    if (this.failing.has(call.name)) {
      throw new Error('helper down');
    }
    const script = this.scripts[call.name];
    if (!script) {
      throw new Error(`no script for ${call.name}`);
    }
    return {
      data: call.schema.parse(withDefaults(call.name, script(call.prompt, this.calls[call.name] ?? 0))),
      usage: HELPER_USAGE,
    };
  }
}

export class FakeAnswerer implements AnswerModel {
  modelId: string = ANSWER_ID;
  /** What the model was sent, as plain role and text, whatever the message shape. */
  requests: { role: string; text: string }[][] = [];
  cacheScopes: string[] = [];
  messageLists: ModelMessage[][] = [];
  systems: string[] = [];
  text = 'The fee is five dollars [1].';
  texts: string[] = [];
  async generate(call: {
    system: string;
    messages: ModelMessage[];
    cacheScope: string;
    signal: AbortSignal;
    onText?: (delta: string) => void;
    onReasoning?: (delta: string) => void;
  }): Promise<AnswerResult> {
    this.messageLists.push(call.messages);
    this.cacheScopes.push(call.cacheScope);
    this.requests.push(
      call.messages.map((m) => ({
        role: m.role,
        text:
          typeof m.content === 'string'
            ? m.content
            : m.content.map((part) => (part.type === 'text' ? part.text : '')).join(''),
      }))
    );
    this.systems.push(call.system);
    const text = this.texts.shift() ?? this.text;
    for (const word of text.split(/(?<= )/)) {
      call.onText?.(word);
      // A real model sends tokens over time.
      await new Promise((resolve) => setTimeout(resolve, 1));
    }
    return { text, reasoning: null, finishReason: 'stop', usage: ANSWER_USAGE };
  }
}

export const NO_DOCUMENTS: DocumentAccess = {
  list: async () => [],
  loadWhole: async () => [],
  searchWithin: async () => [],
  loadByIds: async () => [],
};

export interface Harness {
  deps: RagGraphDeps;
  helper: FakeHelper;
  looker: FakeHelper;
  answerer: FakeAnswerer;
  ledger: UsageLedger;
  steps: TraceStep[];
  /** Everything the client would see, in order. */
  events: string[];
  queries: string[];
  /** The extra searches each retrieval was given. */
  planned: string[][];
}

/** A graph run with fake models; `retrieve` answers each query from a script. */
export function harness(options: {
  retrieve: (query: string, call: number) => CitationItem[];
  /** Retrieval confidence; anything but high is a sign of a gap. */
  confidence?: ConfidenceLevel;
  emptyExtraSearches?: number;
  overrides?: Partial<RagGraphDeps>;
}): Harness {
  const helper = new FakeHelper();
  const looker = new FakeHelper();
  looker.modelId = ANSWER_ID;
  const answerer = new FakeAnswerer();
  const ledger = new UsageLedger();
  const steps: TraceStep[] = [];
  const events: string[] = [];
  const queries: string[] = [];
  const planned: string[][] = [];
  const deps: RagGraphDeps = {
    question: 'What is the fee?',
    history: { turns: [], skippedCount: 0 },
    outline: 'Contract: Fees; Termination',
    documentTitles: ['Contract'],
    cacheScope: 'conversation-1',
    plainFirstQuestion: false,
    helperLabel: 'Helper',
    answerLabel: 'Answerer',
    helper,
    looker,
    answerer,
    answerThinks: false,
    retrieve: async (request): Promise<RetrievalResult> => {
      queries.push(request.query);
      const citations = options.retrieve(request.query, queries.length);
      events.push(`retrieve:${request.query}`);
      const plan = await request.plan;
      planned.push(plan.searches);
      return {
        citations,
        shouldAbstain: citations.length === 0,
        confidence: options.confidence ?? CONFIDENCE_LEVELS.HIGH,
        activeDocumentCount: 1,
        contextBlock: '',
        contextChunkTokens: 0,
        isFullContext: false,
        contextKey: null,
        wasReranked: false,
        searchCount: 1 + plan.searches.length,
        emptyExtraSearches: options.emptyExtraSearches ?? 0,
      };
    },
    documents: NO_DOCUMENTS,
    ledger,
    onStep: (step) => {
      steps.push(step);
      events.push(`step:${step.id}`);
    },
    onCitations: () => events.push('citations'),
    onText: () => events.push('text'),
    onReasoning: () => events.push('reasoning'),
    signal: new AbortController().signal,
    ...options.overrides,
  };
  helper.scripts.plan = () => ({
    action: 'retrieve',
    reply: '',
    question: 'What is the fee?',
    searches: [],
    requiredFacts: ['the fee'],
    scope: 'focused',
    wantsEveryItem: false, aboutDocuments: false,
    fields: [],
  });
  helper.scripts.assess = (prompt) => ({
    facts: [
      {
        factId: 1,
        fact: 'the fee',
        status: 'found',
        passageIds: prompt.includes('id="1"') ? [1] : [],
        newSearch: '',
      },
    ],
  });
  return { deps, helper, looker, answerer, ledger, steps, events, queries, planned };
}

export { NO_USAGE };

export interface FakeDocument {
  documentId: string;
  title: string;
  tokenCount: number;
  passages: CitationItem[];
}

/** In-memory documents that count how each one was read. */
export function memoryDocuments(docs: FakeDocument[]) {
  const reads: { whole: string[]; searched: string[]; searchQueries: string[][] } = {
    whole: [],
    searched: [],
    searchQueries: [],
  };
  const access: DocumentAccess = {
    list: async () =>
      docs.map((d) => ({ documentId: d.documentId, title: d.title, tokenCount: d.tokenCount })),
    loadWhole: async (id) => {
      reads.whole.push(id);
      return docs.find((d) => d.documentId === id)?.passages ?? [];
    },
    searchWithin: async (id, queries) => {
      reads.searched.push(id);
      reads.searchQueries.push(queries);
      return docs.find((d) => d.documentId === id)?.passages ?? [];
    },
    loadByIds: async (ids) =>
      docs.flatMap((d) => d.passages).filter((p) => ids.includes(p.chunkId)),
  };
  return { access, reads };
}

export function fakeDocument(
  title: string,
  content: string,
  tokenCount = 300
): FakeDocument {
  const id = `doc-${title.toLowerCase().replace(/\W+/g, '-')}`;
  return {
    documentId: id,
    title,
    tokenCount,
    passages: [
      passage(content, { documentId: id, documentTitle: title, chunkId: randomUUID() }),
    ],
  };
}

/** The shape the worker model returns for one field. */
export function foundRecord(
  field: string,
  quote: string,
  extra: Record<string, string | number | boolean> = {}
) {
  return {
    field,
    status: 'found' as const,
    value: quote,
    quote,
    passageId: 1,
    conditions: '',
    effectiveDate: '',
    calculation: '',
    isoDate: '',
    dateFrom: '',
    addMonths: 0,
    addDays: 0,
    ...extra,
  };
}

export function notStatedRecord(field: string) {
  return {
    field,
    status: 'not_stated' as const,
    value: '',
    quote: '',
    passageId: 0,
    conditions: '',
    effectiveDate: '',
    calculation: '',
    isoDate: '',
    dateFrom: '',
    addMonths: 0,
    addDays: 0,
  };
}

/** A worker's whole answer for one document. */
export function workerOutput(
  records: object[],
  extra: {
    isAmendment?: boolean;
    amends?: { targetDocument: string; clause: string; effect: string; from: string }[];
    ownTitle?: string;
    parties?: string[];
  } = {}
) {
  return {
    records,
    isAmendment: extra.isAmendment ?? false,
    amends: extra.amends ?? [],
    ownTitle: extra.ownTitle ?? '',
    parties: extra.parties ?? [],
  };
}

/** Plans written before routing existed get the defaults a plain question has. */
function withDefaults(name: string, output: object): object {
  return name === 'plan' ? { action: 'retrieve', reply: '', ...output } : output;
}
