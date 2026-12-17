import { Annotation } from '@langchain/langgraph';
import { CONFIDENCE_LEVELS } from '@groundly/shared';
import { GROUNDED_SYSTEM_PROMPT, buildSandboxedContext } from '../../services/rag.js';
import { ANSWER_TIMEOUT_MS, MAX_CHAT_DOCUMENTS, WHOLE_DOCUMENT_MAX_TOKENS } from '../config.js';
import { pluralize, type HelperCaller, type RagGraphDeps } from '../context.js';
import type { DocumentInfo } from '../ports.js';
import type { FieldSpec } from '../schemas.js';
import { buildGroundedMessages } from '../../services/prompt-builder.js';
import { writeAnswer } from '../nodes/write.js';
import type { State, Update } from '../state.js';
import { computeFields, formatComputations } from './compute.js';
import { gateResults } from './gate.js';
import { SYNTHESIS_INSTRUCTIONS, citedChunkIds, formatMatrix } from './matrix.js';
import type { DocumentResult } from './schemas.js';
import type { ReadProgress } from './progress.js';
import { secondLooks } from './looks.js';
import { runWorker } from './worker.js';

/** Input of one worker, sent with `Send`. */
export const WorkerInputState = Annotation.Root({
  document: Annotation<DocumentInfo>,
  fields: Annotation<FieldSpec[]>,
});
export type WorkerInput = typeof WorkerInputState.State;

/** Rough tokens one worker reads and writes, for the budget check. */
const WORKER_OVERHEAD_TOKENS = 2_500;

/** Tokens a read of every document is expected to use. */
export function estimateReadTokens(documents: DocumentInfo[]): number {
  return documents.reduce(
    (sum, d) => sum + Math.min(d.tokenCount, WHOLE_DOCUMENT_MAX_TOKENS) + WORKER_OVERHEAD_TOKENS,
    0
  );
}

export function listDocumentsNode(deps: RagGraphDeps, progress: ReadProgress) {
  return async (state: State): Promise<Update> => {
    const started = Date.now();
    deps.onStep({
      id: 'retrieve',
      label: 'Document search',
      detail: 'Listing your documents.',
      status: 'running',
    });
    const documents = await deps.documents.list();
    if (documents.length === 0) {
      deps.onStep({
        id: 'retrieve',
        label: 'Document search',
        detail: 'Your workspace has no documents ready to search.',
        status: 'abstained',
        durationMs: Date.now() - started,
      });
      return { documents, documentCount: 0, activeDocumentCount: 0, outcome: 'abstained' };
    }
    if (documents.length > MAX_CHAT_DOCUMENTS) {
      const reply = `This question covers ${documents.length} documents, and one question can read at most ${MAX_CHAT_DOCUMENTS}. Pick fewer documents with the document filter and ask again.`;
      deps.onStep({
        id: 'retrieve',
        label: 'Document search',
        detail: `This question covers ${documents.length} documents; the limit is ${MAX_CHAT_DOCUMENTS}.`,
        status: 'abstained',
        durationMs: Date.now() - started,
      });
      return {
        documents: [],
        documentCount: documents.length,
        activeDocumentCount: documents.length,
        outcome: 'too_many_documents',
        reply,
      };
    }
    const needed = estimateReadTokens(documents);
    const remaining = (await deps.remainingTokens?.()) ?? null;
    if (remaining !== null && needed > remaining) {
      // Not a failure: the question is answered from the best passages instead.
      deps.onStep({
        id: 'retrieve',
        label: 'Document search',
        detail: 'Reading every document would use more than your free allowance, so the best passages are searched instead.',
        status: 'running',
      });
      return { documents: [], documentCount: documents.length, scope: 'focused', degraded: true };
    }
    await deps.reserveTokens?.(needed);
    deps.onStep({
      id: 'retrieve',
      label: 'Document search',
      detail: `Reading ${pluralize(documents.length, 'document')} one by one for ${pluralize(state.fields.length, 'field')}.`,
      status: 'running',
    });
    progress.start(documents.length);
    return {
      documents,
      documentCount: documents.length,
      activeDocumentCount: documents.length,
      retrievalMs: Date.now() - started,
    };
  };
}

export function workerNode(deps: RagGraphDeps, callHelper: HelperCaller, progress: ReadProgress) {
  return async (input: WorkerInput): Promise<{ results: DocumentResult[] }> => {
    const result = await runWorker(deps, callHelper, input.document, input.fields);
    progress.finished();
    return { results: [result] };
  };
}

/** After every first read: documents still missing fields are read again by the chosen model. */
export function secondLookNode(deps: RagGraphDeps, callLooker: HelperCaller) {
  return async (state: State): Promise<Update> => {
    const outcome = await secondLooks(deps, callLooker, state.documents, state.fields, state.results);
    return {
      results: outcome.results,
      secondLooks: outcome.looks,
      secondLookFinds: outcome.finds,
    };
  };
}

/** Code only: every document has every field, and amendments are linked. */
export function gateNode(deps: RagGraphDeps) {
  return async (state: State): Promise<Update> => {
    const gate = gateResults(state.documents, state.fields, state.results);
    const unreadable = state.results.filter((r) => r.failed).length;
    deps.onStep({
      id: 'retrieve',
      label: 'Document search',
      detail: `Read ${pluralize(state.documents.length, 'document')} (${pluralize(gate.groups.length, 'contract')}${unreadable > 0 ? `, ${unreadable} could not be read` : ''}).`,
      status: 'done',
      durationMs: state.retrievalMs,
    });
    return {};
  };
}

export interface SynthesisInput {
  documents: DocumentInfo[];
  fields: FieldSpec[];
  results: DocumentResult[];
}

/**
 * Writes the final answer from the matrix. Shared by the chat turn (streamed)
 * and background jobs (not streamed): the callbacks in `deps` decide.
 */
export async function synthesise(
  deps: Pick<
    RagGraphDeps,
    | 'documents' | 'answerer' | 'answerThinks' | 'answerLabel' | 'cacheScope' | 'history' | 'question' | 'ledger'
    | 'onStep' | 'onCitations' | 'onText' | 'onReasoning' | 'signal'
  >,
  input: SynthesisInput
): Promise<Update> {
  const gate = gateResults(input.documents, input.fields, input.results);
  const passages = await deps.documents.loadByIds(citedChunkIds(gate.groups));
  const citations = passages.map((p, i) => ({ ...p, index: i + 1 }));
  const citeOf = new Map(citations.map((c) => [c.chunkId, c.index]));
  const matrix = formatMatrix(gate.groups, gate.unlinked, citeOf);
  const computed = formatComputations(computeFields(input.fields, gate.groups));
  const anyFound = input.results.some((r) => r.records.some((rec) => rec.status === 'found'));
  const confidence = anyFound ? CONFIDENCE_LEVELS.MEDIUM : CONFIDENCE_LEVELS.ABSTAINED;
  deps.onCitations(citations, confidence);

  const result = await writeAnswer(deps, {
    system: `${GROUNDED_SYSTEM_PROMPT}\n\n${SYNTHESIS_INSTRUCTIONS}`,
    messages: buildGroundedMessages({
      history: deps.history,
      contextBlock: buildSandboxedContext(citations),
      isFullContext: false,
      userQuery: `${deps.question}\n\nMatrix of what each document says:\n${matrix}${computed ? `\n\nComputed in code:\n${computed}` : ''}`,
    }),
    cacheScope: deps.cacheScope,
  });
  return {
    citations,
    confidence,
    contextTokens: citations.reduce((sum, c) => sum + Math.ceil(c.content.length / 4), 0),
    answer: result.text,
    reasoning: result.reasoning,
    finishReason: result.finishReason,
    outcome: 'answered',
  };
}

export function synthesiseNode(deps: RagGraphDeps) {
  return (state: State): Promise<Update> =>
    synthesise(deps, {
      documents: state.documents,
      fields: state.fields,
      results: state.results,
    });
}
