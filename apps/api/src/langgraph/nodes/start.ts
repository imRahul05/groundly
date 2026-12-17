import { type HelperCaller, type RagGraphDeps } from '../context.js';
import type { RetrievalResult } from '../ports.js';
import type { State, Update } from '../state.js';
import { SAFETY_REFUSAL_REPLY } from '../safety.js';
import { planUpdate, requestPlan, searchesOf, type Plan } from './plan.js';
import { retrievalUpdate } from './retrieve.js';

/**
 * Plan and first search together, as the native path does. A first question
 * is searched as written while the plan is still being made; a follow-up waits
 * for the plan because it rewrites "and the lowest?" into a full question.
 * A message that needs no search (greeting, refusal) ends here.
 */
export function startNode(deps: RagGraphDeps, callHelper: HelperCaller) {
  return async (state: State): Promise<Update> => {
    const started = Date.now();
    const isFirst = deps.history.turns.length === 0;
    const searching = (): void =>
      deps.onStep({
        id: 'retrieve',
        label: 'Document search',
        detail: 'Looking for matching passages by meaning and by keyword.',
        status: 'running',
      });

    // A plain first question needs no plan: search runs either way.
    const planning: Promise<Plan | null> = deps.plainFirstQuestion
      ? Promise.resolve(null)
      : // Deferred one tick so the first search is already running.
        Promise.resolve().then(() => requestPlan(deps, callHelper));
    let early: Promise<RetrievalResult> | null = null;
    if (isFirst) {
      searching();
      early = deps.retrieve({
        query: deps.question,
        plan: planning.then((plan) => ({
          searches: searchesOf(plan, deps.question),
          wantsEveryItem: plan?.wantsEveryItem ?? false,
        })),
      });
      // Handled when awaited below; this only silences an early rejection.
      early.catch(() => undefined);
    }
    const plan = await planning;
    // Only the plan call decides a safety refusal; a block elsewhere never does.
    const update: Update = callHelper.blocked.has('plan')
      ? { outcome: 'refused', reply: SAFETY_REFUSAL_REPLY }
      : planUpdate(deps, plan);
    const planMs = Date.now() - started;

    if (update.outcome === 'greeting' || update.outcome === 'refused') {
      const refused = update.outcome === 'refused';
      if (early) {
        deps.onStep({
          id: 'retrieve',
          label: 'Document search',
          detail: 'Not needed for this message.',
          status: 'done',
          durationMs: planMs,
        });
      }
      deps.onStep({
        id: 'route',
        label: refused ? 'Checked request' : 'Quick chat',
        detail: refused
          ? `Declined this request — answered directly via ${deps.helperLabel}.`
          : `No document search needed — replied directly via ${deps.helperLabel}.`,
        status: refused ? 'abstained' : 'done',
        durationMs: planMs,
      });
      return update;
    }

    if (update.scope === 'each_document') {
      // Every document is read separately, so the early search is not used.
      return update;
    }
    const query = typeof update.question === 'string' ? update.question : deps.question;
    const searches = Array.isArray(update.searches) ? update.searches : [];
    if (!isFirst) {
      searching();
    }
    const retrievalStart = Date.now();
    const found = await (early ??
      deps.retrieve({
        query,
        plan: Promise.resolve({ searches, wantsEveryItem: plan?.wantsEveryItem ?? false }),
      }));
    const merged = retrievalUpdate(state, found, [query, ...searches], true, retrievalStart);
    return {
      ...update,
      ...merged,
      // Retrieval time counts from the call, not from the plan.
      retrievalMs: Date.now() - (isFirst ? started : retrievalStart),
    };
  };
}

