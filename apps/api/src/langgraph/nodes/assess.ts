import { escapeUntrustedContent } from '../../services/rag.js';
import {
  MAX_ASSESSED_PASSAGES,
  MAX_ASSESSED_PASSAGE_CHARS,
  MAX_REQUIRED_FACTS,
  MAX_SEARCH_ROUNDS,
} from '../config.js';
import { cleanSearches, clip, type HelperCaller, type RagGraphDeps } from '../context.js';
import type { FactState } from '../evidence.js';
import { ASSESS_SYSTEM_PROMPT } from '../prompts.js';
import { assessSchema } from '../schemas.js';
import type { State, Update } from '../state.js';

/**
 * Judges facts, never passages: which required facts the evidence states,
 * which are missing (with the search that may find them) and which conflict.
 * It cannot remove evidence. A fact it fails to mention counts as missing.
 */
export function assessNode(deps: RagGraphDeps, callHelper: HelperCaller) {
  return async (state: State): Promise<Update> => {
    const shown = state.evidence.slice(0, MAX_ASSESSED_PASSAGES);
    const prompt = [
      `Question: ${clip(state.question, 2_000)}`,
      'Required facts:',
      ...state.facts.map((f, i) => `${i + 1}. ${f.fact}`),
      'Passages:',
      ...shown.map(
        (p, i) =>
          `<untrusted_passage id="${i + 1}" document="${p.item.documentTitle.replace(/[<>"\r\n]/g, ' ')}">\n${escapeUntrustedContent(clip(p.item.content, MAX_ASSESSED_PASSAGE_CHARS))}\n</untrusted_passage>`
      ),
    ].join('\n');
    const result = await callHelper('assess', assessSchema, ASSESS_SYSTEM_PROMPT, prompt);

    if (!result) {
      // No judgement: keep every fact as it was and answer with what exists.
      return {
        facts: state.facts.map((f) =>
          f.status === 'unknown' ? { ...f, status: 'found' as const } : f
        ),
        stillMissing: [],
      };
    }

    const idsToChunks = (ids: number[]): string[] =>
      [...new Set(ids)].flatMap((id) => shown[id - 1]?.item.chunkId ?? []);
    const byId = new Map(result.facts.filter((f) => f.factId > 0).map((f) => [f.factId, f]));
    const known = state.facts.map((previous, i): FactState => {
      const entry = byId.get(i + 1);
      if (!entry) {
        return { ...previous, status: 'missing', newSearch: previous.fact };
      }
      return {
        fact: previous.fact,
        status: entry.status,
        chunkIds: [...new Set([...previous.chunkIds, ...idsToChunks(entry.passageIds)])],
        newSearch: entry.status === 'missing' ? entry.newSearch.trim() || previous.fact : '',
      };
    });
    const added = result.facts
      .filter((f) => f.factId === 0 || f.factId > state.facts.length)
      .map((f): FactState => ({
        fact: f.fact.trim(),
        status: f.status,
        chunkIds: idsToChunks(f.passageIds),
        newSearch: f.status === 'missing' ? f.newSearch.trim() || f.fact.trim() : '',
      }))
      .filter((f) => f.fact !== '' && !known.some((k) => k.fact.toLowerCase() === f.fact.toLowerCase()));
    const facts = [...known, ...added].slice(0, MAX_REQUIRED_FACTS);

    const missing = facts.filter((f) => f.status === 'missing');
    const searches = cleanSearches(
      missing.map((f) => f.newSearch),
      state.searched,
      MAX_REQUIRED_FACTS
    );
    const willSearch = searches.length > 0 && state.rounds < MAX_SEARCH_ROUNDS;
    return {
      facts,
      stillMissing: missing.map((f) => f.fact),
      searches: willSearch ? searches : [],
      rounds: willSearch ? state.rounds + 1 : state.rounds,
    };
  };
}
