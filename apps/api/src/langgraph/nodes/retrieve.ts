import type { RagGraphDeps } from '../context.js';
import { toEvidence } from '../evidence.js';
import { CONFIDENCE_LEVELS } from '@groundly/shared';
import type { State, Update } from '../state.js';

/** Native retrieval for the question (first round) or for the missing facts. */
export function retrieveNode(deps: RagGraphDeps) {
  return async (state: State): Promise<Update> => {
    const isFirstRound = state.rounds === 0;
    const queue = isFirstRound ? [state.question, ...state.searches] : state.searches;
    const [query, ...searches] = queue;
    deps.onStep({
      id: 'retrieve',
      label: 'Document search',
      detail: isFirstRound
        ? 'Looking for matching passages by meaning and by keyword.'
        : 'Searching again for the facts that were not found.',
      status: 'running',
    });
    if (query === undefined) {
      return { newPassageCount: 0, searches: [] };
    }
    const started = Date.now();
    const found = await deps.retrieve({
      query,
      searches,
      wantsEveryItem: isFirstRound && state.wantsEveryItem,
    });
    const known = new Set(state.evidence.map((p) => p.item.chunkId));
    const added = found.citations.filter((c) => !known.has(c.chunkId));
    return {
      evidence: found.citations.map(toEvidence),
      newPassageCount: new Set(added.map((c) => c.chunkId)).size,
      searched: queue,
      searches: [],
      activeDocumentCount: found.activeDocumentCount,
      zeroEvidence: isFirstRound && found.shouldAbstain && found.citations.length === 0,
      confidence:
        state.confidence === CONFIDENCE_LEVELS.HIGH || found.confidence === CONFIDENCE_LEVELS.HIGH
          ? CONFIDENCE_LEVELS.HIGH
          : found.shouldAbstain
            ? state.confidence
            : found.confidence,
      retrievalMs: state.retrievalMs + (Date.now() - started),
    };
  };
}
