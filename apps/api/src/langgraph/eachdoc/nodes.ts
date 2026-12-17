import { Annotation } from '@langchain/langgraph';
import { CONFIDENCE_LEVELS } from '@groundly/shared';
import { GROUNDED_SYSTEM_PROMPT, buildSandboxedContext } from '../../services/rag.js';
import { ANSWER_TIMEOUT_MS, MAX_CHAT_DOCUMENTS, WHOLE_DOCUMENT_MAX_TOKENS } from '../config.js';
import { pluralize, type HelperCaller, type RagGraphDeps } from '../context.js';
import type { DocumentInfo } from '../ports.js';
import type { FieldSpec } from '../schemas.js';
import { buildPromptTurns } from '../nodes/prompt.js';
import type { State, Update } from '../state.js';
import { computeFields, formatComputations } from './compute.js';
import { gateResults } from './gate.js';
import { SYNTHESIS_INSTRUCTIONS, citedChunkIds, formatMatrix } from './matrix.js';
import type { DocumentResult } from './schemas.js';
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

export function listDocumentsNode(deps: RagGraphDeps) {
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
      deps.onStep({
        id: 'retrieve',
        label: 'Document search',
        detail: `This question covers ${documents.length} documents, too many for one chat turn.`,
        status: 'abstained',
        durationMs: Date.now() - started,
      });
      return {
        documents: [],
        documentCount: documents.length,
        activeDocumentCount: documents.length,
        outcome: 'needs_job',
      };
    }
    await deps.reserveTokens?.(
      documents.reduce(
        (sum, d) => sum + Math.min(d.tokenCount, WHOLE_DOCUMENT_MAX_TOKENS) + WORKER_OVERHEAD_TOKENS,
        0
      )
    );
    deps.onStep({
      id: 'retrieve',
      label: 'Document search',
      detail: `Reading ${pluralize(documents.length, 'document')} one by one for ${pluralize(state.fields.length, 'field')}.`,
      status: 'running',
    });
    return {
      documents,
      documentCount: documents.length,
      activeDocumentCount: documents.length,
      retrievalMs: Date.now() - started,
    };
  };
}

export function workerNode(deps: RagGraphDeps, callHelper: HelperCaller) {
  return async (input: WorkerInput): Promise<{ results: DocumentResult[] }> => {
    const result = await runWorker(deps, callHelper, input.document, input.fields);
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
    | 'documents' | 'answerer' | 'answerThinks' | 'history' | 'question' | 'ledger'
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

  const started = Date.now();
  deps.onStep(
    deps.answerThinks
      ? { id: 'think', label: 'Thinking', detail: '', status: 'running' }
      : { id: 'generate', label: 'Answer', detail: 'Writing the answer.', status: 'running' }
  );
  const result = await deps.answerer.generate({
    system: `${GROUNDED_SYSTEM_PROMPT}\n\n${SYNTHESIS_INSTRUCTIONS}`,
    turns: buildPromptTurns({
      history: deps.history,
      contextBlock: buildSandboxedContext(citations),
      question: deps.question,
      notes: `Matrix of what each document says:\n${matrix}${computed ? `\n\nComputed in code:\n${computed}` : ''}`,
    }),
    signal: AbortSignal.any([deps.signal, AbortSignal.timeout(ANSWER_TIMEOUT_MS)]),
    onText: deps.onText,
    onReasoning: deps.onReasoning,
  });
  deps.ledger.record('generate', deps.answerer.modelId, result.usage);
  if (deps.answerThinks) {
    deps.onStep({ id: 'think', label: 'Thinking', detail: '', status: 'done', durationMs: Date.now() - started });
  }
  deps.onStep({
    id: 'generate',
    label: 'Answer',
    detail: 'Written from what each document says.',
    status: 'done',
    durationMs: Date.now() - started,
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
