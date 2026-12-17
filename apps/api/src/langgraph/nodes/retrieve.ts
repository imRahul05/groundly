import { CONFIDENCE_LEVELS } from '@groundly/shared';
import type { RagGraphDeps } from '../context.js';
import { toEvidence } from '../evidence.js';
import type { RetrievalResult } from '../ports.js';
import type { State, Update } from '../state.js';

/** Folds one native retrieval into the evidence; evidence only grows. */
export function retrievalUpdate(
  state: State,
  found: RetrievalResult,
  queue: string[],
  isFirstRound: boolean,
  started: number
): Update {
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
    // Only the first search can be a whole document set, and only if no later search adds to it.
    ...(isFirstRound
      ? {
          isFullContext: found.isFullContext,
          contextKey: found.contextKey,
          fullContextBlock: found.isFullContext ? found.contextBlock : '',
          wasReranked: found.wasReranked,
          emptyExtraSearches: found.emptyExtraSearches,
        }
      : {}),
  };
}

/** A further search for the facts the assessment found missing. */
export function retrieveNode(deps: RagGraphDeps) {
  return async (state: State): Promise<Update> => {
    const [query, ...searches] = state.searches;
    deps.onStep({
      id: 'retrieve',
      label: 'Document search',
      detail: 'Searching again for the facts that were not found.',
      status: 'running',
    });
    if (query === undefined) {
      return { newPassageCount: 0, searches: [] };
    }
    const started = Date.now();
    const found = await deps.retrieve({
      query,
      plan: Promise.resolve({ searches, wantsEveryItem: false }),
    });
    return {
      ...retrievalUpdate(state, found, state.searches, false, started),
      // More passages than the whole set: the stored block no longer matches.
      isFullContext: false,
      fullContextBlock: '',
    };
  };
}

/** The first search when planning already happened: a question that fell back from an each-document read. */
export function searchNode(deps: RagGraphDeps) {
  return async (state: State): Promise<Update> => {
    const started = Date.now();
    const found = await deps.retrieve({
      query: state.question,
      plan: Promise.resolve({ searches: state.searches, wantsEveryItem: state.wantsEveryItem }),
    });
    return retrievalUpdate(state, found, [state.question, ...state.searches], true, started);
  };
}
