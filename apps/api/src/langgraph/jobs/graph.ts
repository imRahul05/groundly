import {
  END,
  START,
  Send,
  StateGraph,
  interrupt,
  type BaseCheckpointSaver,
} from '@langchain/langgraph';
import { toStoredCitations } from '../../services/citations.js';
import { MAX_JOB_DOCUMENTS } from '../config.js';
import { createHelperCaller, type RagGraphDeps } from '../context.js';
import { gateResults } from '../eachdoc/gate.js';
import { WorkerInputState, type WorkerInput } from '../eachdoc/nodes.js';
import { synthesise } from '../eachdoc/nodes.js';
import { secondLooks } from '../eachdoc/looks.js';
import { runWorker } from '../eachdoc/worker.js';
import type { UsageLedger } from '../ledger.js';
import { planNode } from '../nodes/plan.js';
import type { AnswerModel, DocumentAccess, HelperModel } from '../ports.js';
import { estimateJob } from './estimate.js';
import { reviewItems } from './review.js';
import { decisionSchema } from './schemas.js';
import { JobState, type JobStateType, type JobUpdate } from './state.js';

export interface JobGraphDeps {
  helper: HelperModel;
  /** The chosen model at low reasoning; reads again what the helper missed. */
  looker: HelperModel;
  answerer: AnswerModel;
  answerThinks: boolean;
  documents: DocumentAccess;
  ledger: UsageLedger;
  signal: AbortSignal;
  /** Called once each time a document has been read. */
  onProgress: () => Promise<void>;
}

const NODE_TIMEOUT_MS = 10 * 60_000;

/**
 * One question over many documents, in steps that may pause for the user:
 * prepare -> approve -> workers -> gate -> review -> synthesise.
 * Whatever a node does before its `interrupt` is repeated when it resumes, so
 * the two interrupt nodes do nothing else first.
 */
export function buildJobGraph(deps: JobGraphDeps, checkpointer: BaseCheckpointSaver) {
  const callHelper = createHelperCaller(deps);
  const callLooker = createHelperCaller({ helper: deps.looker, ledger: deps.ledger, signal: deps.signal });
  const noop = (): void => undefined;
  const chatDeps = (question: string): Pick<
    RagGraphDeps,
    | 'documents' | 'answerer' | 'answerThinks' | 'answerLabel' | 'cacheScope' | 'history' | 'question' | 'ledger'
    | 'onStep' | 'onCitations' | 'onText' | 'onReasoning' | 'signal'
  > => ({
    documents: deps.documents,
    answerer: deps.answerer,
    answerThinks: deps.answerThinks,
    answerLabel: deps.answerer.modelId,
    cacheScope: 'job',
    history: { turns: [], skippedCount: 0 },
    question,
    ledger: deps.ledger,
    onStep: noop,
    onCitations: noop,
    onText: noop,
    onReasoning: noop,
    signal: deps.signal,
  });

  const prepare = async (state: JobStateType): Promise<JobUpdate> => {
    const documents = await deps.documents.list();
    if (documents.length === 0) {
      return { failure: 'No documents are ready to read.' };
    }
    if (documents.length > MAX_JOB_DOCUMENTS) {
      return {
        failure: `This covers ${documents.length} documents; one job reads at most ${MAX_JOB_DOCUMENTS}. Limit it to fewer documents.`,
      };
    }
    let fields = state.fields;
    if (fields.length === 0) {
      const plan = await planNode(
        {
          history: { turns: [], skippedCount: 0 },
          outline: '',
          documentTitles: documents.map((d) => d.title),
          question: state.question,
        },
        callHelper
      )();
      fields = Array.isArray(plan.fields) ? plan.fields : [];
    }
    if (fields.length === 0) {
      return {
        failure: 'Could not work out which facts to collect from each document. Name the fields in the request.',
      };
    }
    return {
      documents,
      fields,
      estimate: estimateJob({
        documents,
        fieldCount: fields.length,
        helperModelId: deps.helper.modelId,
        answerModelId: deps.answerer.modelId,
      }),
    };
  };

  /** Nothing runs before `interrupt`, so resuming repeats nothing. */
  const approve = (state: JobStateType): JobUpdate => {
    const raw = interrupt({ kind: 'approval' });
    const decision = decisionSchema.parse(raw);
    return {
      cancelled: decision.action === 'cancel',
      fields: decision.fields ?? state.fields,
    };
  };

  const worker = async (
    input: WorkerInput
  ): Promise<Pick<JobUpdate, 'results'>> => {
    const result = await runWorker(deps, callHelper, input.document, input.fields);
    await deps.onProgress();
    return { results: [result] };
  };

  /** After every first read: documents still missing fields are read again by the chosen model. */
  const secondLook = async (state: JobStateType): Promise<JobUpdate> => {
    const outcome = await secondLooks(deps, callLooker, state.documents, state.fields, state.results);
    return {
      results: outcome.results,
      secondLooks: outcome.looks,
      secondLookFinds: outcome.finds,
    };
  };

  /** Code only; safe to repeat. */
  const gate = (state: JobStateType): JobUpdate => ({
    review: reviewItems(gateResults(state.documents, state.fields, state.results)),
  });

  const askReview = (state: JobStateType): JobUpdate => {
    if (state.review.length === 0) {
      return {};
    }
    const raw = interrupt({ kind: 'review', items: state.review });
    return { cancelled: decisionSchema.parse(raw).action === 'cancel' };
  };

  const write = async (state: JobStateType): Promise<JobUpdate> => {
    const written = await synthesise(chatDeps(state.question), {
      documents: state.documents,
      fields: state.fields,
      results: state.results,
    });
    return {
      answer: typeof written.answer === 'string' ? written.answer : '',
      citations: toStoredCitations(Array.isArray(written.citations) ? written.citations : []),
    };
  };

  const afterPrepare = (state: JobStateType): 'approve' | typeof END =>
    state.failure ? END : 'approve';
  const fanOut = (state: JobStateType): Send[] | typeof END =>
    state.cancelled
      ? END
      : state.documents.map(
          (document): Send =>
            new Send('worker', { document, fields: state.fields } satisfies WorkerInput)
        );
  const afterReview = (state: JobStateType): 'write' | typeof END =>
    state.cancelled ? END : 'write';

  return new StateGraph(JobState)
    .addNode('prepare', prepare, { timeout: NODE_TIMEOUT_MS })
    .addNode('approve', approve)
    .addNode('worker', worker, { input: WorkerInputState, timeout: NODE_TIMEOUT_MS })
    .addNode('second_look', secondLook, { timeout: NODE_TIMEOUT_MS })
    .addNode('gate', gate)
    .addNode('ask_review', askReview)
    .addNode('write', write, { timeout: NODE_TIMEOUT_MS })
    .addEdge(START, 'prepare')
    .addConditionalEdges('prepare', afterPrepare, ['approve', END])
    .addConditionalEdges('approve', fanOut, ['worker', END])
    .addEdge('worker', 'second_look')
    .addEdge('second_look', 'gate')
    .addEdge('gate', 'ask_review')
    .addConditionalEdges('ask_review', afterReview, ['write', END])
    .addEdge('write', END)
    .compile({ checkpointer });
}

