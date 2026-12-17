import './config.js';
import { END, Send, START, StateGraph, type LangGraphRunnableConfig } from '@langchain/langgraph';
import { CONFIDENCE_LEVELS, type CitationItem, type ConfidenceLevel } from '@groundly/shared';
import {
  GRAPH_RECURSION_LIMIT,
  MAX_EMPTY_RETRIES,
  MIN_FACTS_TO_ASSESS,
  WORKER_CONCURRENCY,
  ANSWER_TIMEOUT_MS,
} from './config.js';
import { createHelperCaller, type RagGraphDeps } from './context.js';
import { RagState, type Outcome, type State, type Update } from './state.js';
import { streamEventSchema } from './stream.js';
import { assessNode } from './nodes/assess.js';
import { abstainNode, checkNode, generateNode } from './nodes/answer.js';
import { startNode } from './nodes/start.js';
import { retrieveNode, searchNode } from './nodes/retrieve.js';
import { createReadProgress } from './eachdoc/progress.js';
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
  /** What to say for a greeting, a refusal or a question over too many documents. */
  reply: string;
  /** The each-document read did not fit the free allowance; the best passages were used. */
  degraded: boolean;
}

/**
 * Corrective RAG for focused questions:
 *
 *   start (plan + first search) -> [assess -> retrieve for missing facts, only
 *   when the evidence shows a gap] -> generate (streamed) -> check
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

  const progress = createReadProgress(deps);
  const afterStart = (state: State): 'list_documents' | 'generate' | 'assess' | 'abstain' | typeof END => {
    if (state.outcome === 'greeting' || state.outcome === 'refused') {
      return END;
    }
    if (state.scope === 'each_document') {
      return 'list_documents';
    }
    return afterRetrieve(state);
  };
  /** One worker per document; LangGraph runs them with limited concurrency. */
  const fanOut = (state: State): Send[] | 'abstain' | 'search' | typeof END => {
    if (state.outcome === 'too_many_documents') {
      return END;
    }
    if (state.degraded) {
      return 'search';
    }
    if (state.documents.length === 0) {
      return 'abstain';
    }
    return state.documents.map(
      (document): Send => new Send('worker', { document, fields: state.fields } satisfies WorkerInput)
    );
  };
  /** Cheap by default: the assessment runs only when the evidence shows a gap. */
  const afterRetrieve = (state: State): 'assess' | 'generate' | 'abstain' => {
    if (state.zeroEvidence || state.evidence.length === 0) {
      return 'abstain';
    }
    if (state.rounds === 0) {
      const hasGap =
        state.confidence !== CONFIDENCE_LEVELS.HIGH ||
        state.emptyExtraSearches > 0 ||
        // The whole document set is already in the prompt: nothing more to find.
        (!state.isFullContext && state.facts.length >= MIN_FACTS_TO_ASSESS) ||
        state.degraded && state.facts.length > 1;
      return hasGap ? 'assess' : 'generate';
    }
    // A round that found nothing new would only repeat the assessment.
    return state.newPassageCount === 0 ? 'generate' : 'assess';
  };
  const afterAssess = (state: State): 'retrieve' | 'generate' =>
    state.searches.length > 0 ? 'retrieve' : 'generate';
  const afterGenerate = (state: State): 'generate' | 'check' =>
    state.answer.trim().length === 0 && state.emptyRetries <= MAX_EMPTY_RETRIES
      ? 'generate'
      : 'check';

  return new StateGraph(RagState)
    .addNode('start', startNode(deps, callHelper), { timeout: NODE_TIMEOUT_MS })
    .addNode('search', searchNode(deps), { timeout: NODE_TIMEOUT_MS })
    .addNode('retrieve', retrieveNode(deps), { timeout: NODE_TIMEOUT_MS })
    .addNode('assess', assessNode(deps, callHelper), { timeout: NODE_TIMEOUT_MS })
    .addNode('generate', streaming(generateNode), { timeout: NODE_TIMEOUT_MS })
    .addNode('check', checkNode(deps, callHelper), { timeout: NODE_TIMEOUT_MS })
    .addNode('list_documents', listDocumentsNode(deps, progress), { timeout: NODE_TIMEOUT_MS })
    .addNode('worker', workerNode(deps, callHelper, progress), { input: WorkerInputState, timeout: NODE_TIMEOUT_MS })
    .addNode('second_look', secondLookNode(deps, callLooker), { timeout: NODE_TIMEOUT_MS })
    .addNode('gate', gateNode(deps))
    .addNode('synthesise', streaming(synthesiseNode), { timeout: NODE_TIMEOUT_MS })
    .addNode('abstain', abstainNode(deps))
    .addEdge(START, 'start')
    .addConditionalEdges('start', afterStart, ['list_documents', 'assess', 'generate', 'abstain', END])
    .addConditionalEdges('list_documents', fanOut, ['worker', 'abstain', 'search', END])
    .addConditionalEdges('search', afterRetrieve, ['assess', 'generate', 'abstain'])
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
    reply: final.reply,
    degraded: final.degraded,
  };
}
