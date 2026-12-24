import { createCohere } from '@ai-sdk/cohere';
import { rerank } from 'ai';
import { env } from '../config/env.js';
import type { HybridCandidate } from './rag.js';

const RERANK_TIMEOUT_MS = 2_000;
/** Below this there is nothing to gain: every passage fits in the prompt. */
const MIN_CANDIDATES_TO_RERANK = 7;

const STOP_WORDS = new Set([
  'a',
  'an',
  'and',
  'are',
  'as',
  'at',
  'be',
  'by',
  'can',
  'did',
  'do',
  'does',
  'for',
  'from',
  'has',
  'have',
  'how',
  'in',
  'is',
  'it',
  'of',
  'on',
  'or',
  'please',
  'tell',
  'that',
  'the',
  'their',
  'there',
  'this',
  'to',
  'was',
  'what',
  'when',
  'where',
  'which',
  'who',
  'why',
  'with',
]);

function extractQueryTerms(query: string): string[] {
  const tokens = query
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]+/gu, ' ')
    .split(/\s+/)
    .filter((token) => token.length >= 2 && !STOP_WORDS.has(token));
  return Array.from(new Set(tokens));
}

function buildQueryBigrams(terms: readonly string[]): string[] {
  const bigrams: string[] = [];
  for (let i = 0; i < terms.length - 1; i += 1) {
    bigrams.push(`${terms[i]} ${terms[i + 1]}`);
  }
  return bigrams;
}

/**
 * Fast, deterministic, provider-agnostic second-stage reranker.
 * Combines normalized base RRF score with exact query-term coverage,
 * multi-word phrase matches, and heading/section-path alignment so the most
 * directly answering passage ranks at the top across ALL chat providers.
 */
export function localPrecisionRerank(
  query: string,
  candidates: readonly HybridCandidate[]
): HybridCandidate[] {
  if (candidates.length <= 1) {
    return [...candidates];
  }

  const terms = extractQueryTerms(query);
  if (terms.length === 0) {
    return [...candidates];
  }

  const bigrams = buildQueryBigrams(terms);
  const maxRrf = Math.max(
    ...candidates.map((c) => c.rrfScore),
    0.0001
  );

  const scored = candidates.map((candidate, originalIndex) => {
    const contentLower = candidate.content.toLowerCase();
    const headingLower = `${candidate.documentTitle} ${candidate.sectionPath}`.toLowerCase();

    let termHits = 0;
    let headingHits = 0;
    for (const term of terms) {
      if (contentLower.includes(term)) termHits += 1;
      if (headingLower.includes(term)) headingHits += 1;
    }

    let phraseHits = 0;
    for (const bigram of bigrams) {
      if (contentLower.includes(bigram) || headingLower.includes(bigram)) {
        phraseHits += 1;
      }
    }

    const baseRrfNorm = candidate.rrfScore / maxRrf;
    const termCoverage = termHits / terms.length;
    const headingCoverage = headingHits / terms.length;
    const phraseCoverage =
      bigrams.length > 0 ? phraseHits / bigrams.length : 0;

    // Preserve strong semantic/RRF signal while rewarding exact evidence & section alignment.
    const compositeScore =
      baseRrfNorm * 0.45 +
      termCoverage * 0.25 +
      phraseCoverage * 0.15 +
      headingCoverage * 0.15;

    return { candidate, compositeScore, originalIndex };
  });

  scored.sort((a, b) => {
    const diff = b.compositeScore - a.compositeScore;
    return Math.abs(diff) > 1e-9 ? diff : a.originalIndex - b.originalIndex;
  });

  return scored.map((entry) => entry.candidate);
}

/**
 * Provider-agnostic second-stage ranking:
 * - Tier 1: Cohere cross-encoder reranker when `RERANK_COHERE_API_KEY` is set.
 * - Tier 2: Deterministic local precision reranker (zero latency, works for
 *   every chat provider without extra keys or network calls).
 */
export async function rerankCandidates(
  query: string,
  candidates: HybridCandidate[],
  abortSignal?: AbortSignal
): Promise<HybridCandidate[] | null> {
  if (candidates.length < MIN_CANDIDATES_TO_RERANK) {
    return null;
  }

  if (env.RERANK_COHERE_API_KEY) {
    try {
      const cohere = createCohere({ apiKey: env.RERANK_COHERE_API_KEY });
      const { ranking } = await rerank({
        model: cohere.reranking(env.RERANK_MODEL),
        query,
        documents: candidates.map((c) => `${c.documentTitle}\n${c.content}`),
        maxRetries: 0,
        abortSignal: abortSignal
          ? AbortSignal.any([
              abortSignal,
              AbortSignal.timeout(RERANK_TIMEOUT_MS),
            ])
          : AbortSignal.timeout(RERANK_TIMEOUT_MS),
      });
      const ordered = ranking.flatMap((r) => candidates[r.originalIndex] ?? []);
      if (ordered.length > 0) {
        return ordered;
      }
    } catch (err) {
      if (!abortSignal?.aborted) {
        console.warn(
          '[rerank] cross-encoder failed, falling back to local precision rerank:',
          err instanceof Error ? err.name : 'unknown error'
        );
      }
    }
  }

  return localPrecisionRerank(query, candidates);
}
