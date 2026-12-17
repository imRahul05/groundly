import './config.js';
import { END, Send, START, StateGraph, type LangGraphRunnableConfig } from '@langchain/langgraph';
import { CONFIDENCE_LEVELS, type CitationItem, type ConfidenceLevel } from '@groundly/shared';
import {
  GRAPH_RECURSION_LIMIT,
  MAX_EMPTY_RETRIES,
  WORKER_CONCURRENCY,
  ANSWER_TIMEOUT_MS,
} from './config.js';
import { createHelperCaller, type RagGraphDeps } from './context.js';
import { RagState, type Outcome, type State, type Update } from './state.js';
import { streamEventSchema } from './stream.js';
import { assessNode } from './nodes/assess.js';
import { abstainNode, checkNode, generateNode } from './nodes/answer.js';
import { planNode } from './nodes/plan.js';
import { retrieveNode } from './nodes/retrieve.js';
import { gateNode, listDocumentsNode, secondLookNode, synthesiseNode, workerNode, WorkerInputState, type WorkerInput } from './eachdoc/nodes.js';
import type { AnswerFinishReason } from './ports.js';

export type { RagGraphDeps } from './context.js';

const NODE_TIMEOUT_MS = ANSWER_TIMEOUT_MS + 30_000;

export interface RagGraphResult {
  outcome: Outcome;
  scope: 'focused' | 'each_document';
  answer: string;
  reasoning: string | null;
  finishReason: AnswerFinishReason;
  citations: CitationItem[];
  contextTokens: number;
  activeDocumentCount: number;
  confidence: ConfidenceLevel;
  flaggedClaims: string[];
  rounds: number;
  searchCount: number;
  stillMissing: string[];
  documentCount: number;
  secondLooks: number;
  secondLookFinds: number;
  retrievalMs: number;
}

/**
 * Corrective RAG for focused questions:
 *
 *   plan -> retrieve -> assess -> (retrieve for missing facts, 2 rounds) ->
 *   generate (streamed) -> check
 *
 * Evidence only grows; the assessor judges facts and never removes passages.
 */
export function buildRagGraph(deps: RagGraphDeps) {
  const callHelper = createHelperCaller(deps);
  const callLooker = createHelperCaller({ helper: deps.looker, ledger: deps.ledger, signal: deps.signal });

  /** Gives a node deps whose token callbacks write to LangGraph's custom stream. */
  const streaming =
    (build: (d: RagGraphDeps) => (state: State) => Promise<Update>) =>
    (state: State, config: LangGraphRunnableConfig) =>
      build({
        ...deps,
        onText: (delta) => config.writer?.({ kind: 'text', delta }),
        onReasoning: (delta) => config.writer?.({ kind: 'reasoning', delta }),
      })(state);

  const afterPlan = (state: State): 'retrieve' | 'list_documents' =>
    state.scope === 'each_document' ? 'list_documents' : 'retrieve';
  /** One worker per document; LangGraph runs them with limited concurrency. */
  const fanOut = (state: State): Send[] | 'abstain' | typeof END => {
    if (state.outcome === 'needs_job') {
      return END;
    }
    if (state.documents.length === 0) {
      return 'abstain';
    }
    return state.documents.map(
      (document): Send => new Send('worker', { document, fields: state.fields } satisfies WorkerInput)
    );
  };
  const afterRetrieve = (state: State): 'assess' | 'generate' | 'abstain' => {
    if (state.zeroEvidence || state.evidence.length === 0) {
      return 'abstain';
    }
    // A round that found nothing new would only repeat the assessment.
    return state.rounds > 0 && state.newPassageCount === 0 ? 'generate' : 'assess';
  };
  const afterAssess = (state: State): 'retrieve' | 'generate' =>
    state.searches.length > 0 ? 'retrieve' : 'generate';
  const afterGenerate = (state: State): 'generate' | 'check' =>
    state.answer.trim().length === 0 && state.emptyRetries <= MAX_EMPTY_RETRIES
      ? 'generate'
      : 'check';

  return new StateGraph(RagState)
    .addNode('plan', planNode(deps, callHelper), { timeout: NODE_TIMEOUT_MS })
    .addNode('retrieve', retrieveNode(deps), { timeout: NODE_TIMEOUT_MS })
    .addNode('assess', assessNode(deps, callHelper), { timeout: NODE_TIMEOUT_MS })
    .addNode('generate', streaming(generateNode), { timeout: NODE_TIMEOUT_MS })
    .addNode('check', checkNode(deps, callHelper), { timeout: NODE_TIMEOUT_MS })
    .addNode('list_documents', listDocumentsNode(deps), { timeout: NODE_TIMEOUT_MS })
    .addNode('worker', workerNode(deps, callHelper), { input: WorkerInputState, timeout: NODE_TIMEOUT_MS })
    .addNode('second_look', secondLookNode(deps, callLooker), { timeout: NODE_TIMEOUT_MS })
    .addNode('gate', gateNode(deps))
    .addNode('synthesise', streaming(synthesiseNode), { timeout: NODE_TIMEOUT_MS })
    .addNode('abstain', abstainNode(deps))
    .addEdge(START, 'plan')
    .addConditionalEdges('plan', afterPlan, ['retrieve', 'list_documents'])
    .addConditionalEdges('list_documents', fanOut, ['worker', 'abstain', END])
    .addEdge('worker', 'second_look')
    .addEdge('second_look', 'gate')
    .addEdge('gate', 'synthesise')
    .addEdge('synthesise', 'check')
    .addConditionalEdges('retrieve', afterRetrieve, ['assess', 'generate', 'abstain'])
    .addConditionalEdges('assess', afterAssess, ['retrieve', 'generate'])
    .addConditionalEdges('generate', afterGenerate, ['generate', 'check'])
    .addEdge('check', END)
    .addEdge('abstain', END)
    .compile();
}

export async function runRagGraph(deps: RagGraphDeps): Promise<RagGraphResult> {
  const graph = buildRagGraph(deps);
  const stream = await graph.stream(
    {},
    {
      streamMode: ['custom', 'values'],
      recursionLimit: GRAPH_RECURSION_LIMIT,
      maxConcurrency: WORKER_CONCURRENCY,
      signal: deps.signal,
    }
  );
  let final: State | null = null;
  for await (const [mode, chunk] of stream) {
    if (mode === 'values') {
      final = chunk;
      continue;
    }
    const event = streamEventSchema.safeParse(chunk);
    if (event.success) {
      (event.data.kind === 'text' ? deps.onText : deps.onReasoning)(event.data.delta);
    }
  }
  if (!final) {
    throw new Error('The graph ended without a result.');
  }
  const answered = final.outcome === 'answered';
  return {
    outcome: final.outcome,
    scope: final.scope,
    answer: answered ? final.answer : '',
    reasoning: answered ? final.reasoning : null,
    finishReason: final.finishReason,
    citations: final.citations,
    contextTokens: final.contextTokens,
    activeDocumentCount: final.activeDocumentCount,
    confidence: answered ? final.confidence : CONFIDENCE_LEVELS.ABSTAINED,
    flaggedClaims: final.flaggedClaims,
    rounds: final.rounds,
    searchCount: final.searched.length,
    stillMissing: final.stillMissing,
    documentCount: final.documentCount,
    secondLooks: final.secondLooks,
    secondLookFinds: final.secondLookFinds,
    retrievalMs: final.retrievalMs,
  };
}
