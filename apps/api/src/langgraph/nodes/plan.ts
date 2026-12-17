import type { z } from 'zod';
import { buildRetrievalQuery } from '../../services/chat-history.js';
import {
  MAX_REQUIRED_FACTS,
  MAX_FIELDS,
  MAX_SEARCH_QUERIES,
} from '../config.js';
import { clip, cleanSearches, type HelperCaller, type RagGraphDeps } from '../context.js';
import type { FactState } from '../evidence.js';
import { PLAN_SYSTEM_PROMPT } from '../prompts.js';
import { planSchema } from '../schemas.js';
import type { Update } from '../state.js';

const MAX_PRIOR_TURNS = 4;
const MAX_PRIOR_TURN_CHARS = 400;
const MAX_QUESTION_CHARS = 2_000;
const MAX_TITLES_CHARS = 1_500;
/** More active documents than this makes "which of them" a per-document question. */
const MIN_DOCUMENTS_FOR_UNITS = 3;

export type Plan = z.infer<typeof planSchema>;
export type PlanDeps = Pick<RagGraphDeps, 'history' | 'outline' | 'documentTitles' | 'question'>;

/** The helper's plan, or null when it fails: then the question is searched as written. */
export function requestPlan(deps: PlanDeps, callHelper: HelperCaller): Promise<Plan | null> {
  const recent = deps.history.turns
    .slice(-MAX_PRIOR_TURNS)
    .map(
      (turn) =>
        `${turn.role === 'user' ? 'User' : 'Assistant'}: ${clip(turn.text.replace(/\s+/g, ' ').trim(), MAX_PRIOR_TURN_CHARS)}`
    )
    .join('\n');
  const prompt = [
    `Documents (${deps.documentTitles.length}): ${clip(deps.documentTitles.map((title) => title.replace(/\s+/g, ' ').trim()).join('; '), MAX_TITLES_CHARS) || 'none'}`,
    deps.outline.trim().length > 0
      ? `Sections (one document per line):\n${deps.outline.trim()}`
      : 'Sections: not available',
    recent ? `Recent turns:\n${recent}` : 'Recent turns: none',
    `Latest message: ${clip(deps.question, MAX_QUESTION_CHARS)}`,
  ].join('\n\n');
  return callHelper('plan', planSchema, PLAN_SYSTEM_PROMPT, prompt);
}

/** The searches the native retrieval runs besides the question itself. */
export function searchesOf(plan: Plan | null, question: string): string[] {
  return cleanSearches(plan?.searches ?? [], [question], MAX_SEARCH_QUERIES);
}

/** What the plan means for the rest of the graph. */
export function planUpdate(deps: PlanDeps, plan: Plan | null): Update {
  const reply = plan?.reply.trim() ?? '';
  if (plan && plan.action !== 'retrieve' && reply !== '') {
    return { outcome: plan.action === 'refuse' ? 'refused' : 'greeting', reply };
  }
  // A first question already stands alone; its exact words search best.
  // When the plan fails, a follow-up still gets the words of the turn before it.
  const question =
    deps.history.turns.length === 0
      ? deps.question
      : plan?.question.trim() || buildRetrievalQuery(deps.history.turns, deps.question);
  const facts = cleanSearches(plan?.requiredFacts ?? [], [], MAX_REQUIRED_FACTS);
  const fields = (plan?.fields ?? [])
    .filter((f) => f.name.trim() !== '')
    .slice(0, MAX_FIELDS)
    .map((f) => ({ ...f, alsoCalled: f.alsoCalled.map((a) => a.trim()).filter(Boolean).slice(0, 6) }));
  return {
    question,
    searches: searchesOf(plan, question),
    // The planner's own flag, not a regex: a question about the documents as
    // units over a long list is answered document by document.
    scope:
      fields.length > 0 &&
      (plan?.scope === 'each_document' ||
        (plan?.aboutDocuments === true &&
          plan.wantsEveryItem &&
          deps.documentTitles.length > MIN_DOCUMENTS_FOR_UNITS))
        ? 'each_document'
        : 'focused',
    wantsEveryItem: plan?.wantsEveryItem ?? false,
    fields,
    facts: (facts.length > 0 ? facts : [question]).map(
      (fact): FactState => ({ fact, status: 'unknown', chunkIds: [], newSearch: '' })
    ),
  };
}

/** Plan and fields only, for jobs, which have no retrieval of their own. */
export function planNode(deps: PlanDeps, callHelper: HelperCaller) {
  return async (): Promise<Update> => planUpdate(deps, await requestPlan(deps, callHelper));
}
