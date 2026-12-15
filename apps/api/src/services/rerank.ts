import { createCohere } from '@ai-sdk/cohere';
import { rerank } from 'ai';
import { env } from '../config/env.js';
import type { HybridCandidate } from './rag.js';

const RERANK_TIMEOUT_MS = 2_000;
/** Below this there is nothing to gain: every passage fits in the prompt. */
const MIN_CANDIDATES_TO_RERANK = 7;

/**
 * Optional second-stage ranking with a cross-encoder, enabled by setting
 * RERANK_COHERE_API_KEY. It sends the question and candidate passages to
 * Cohere, so it stays off unless the operator opts in. Returns null when it
 * is off or fails, and the caller keeps the fused order.
 */
export async function rerankCandidates(
  query: string,
  candidates: HybridCandidate[],
  abortSignal?: AbortSignal
): Promise<HybridCandidate[] | null> {
  if (
    !env.RERANK_COHERE_API_KEY ||
    candidates.length < MIN_CANDIDATES_TO_RERANK
  ) {
    return null;
  }

  try {
    const cohere = createCohere({ apiKey: env.RERANK_COHERE_API_KEY });
    const { ranking } = await rerank({
      model: cohere.reranking(env.RERANK_MODEL),
      query,
      documents: candidates.map((c) => `${c.documentTitle}\n${c.content}`),
      maxRetries: 0,
      abortSignal: abortSignal
        ? AbortSignal.any([abortSignal, AbortSignal.timeout(RERANK_TIMEOUT_MS)])
        : AbortSignal.timeout(RERANK_TIMEOUT_MS),
    });
    const ordered = ranking.flatMap((r) => candidates[r.originalIndex] ?? []);
    return ordered.length > 0 ? ordered : null;
  } catch (err) {
    if (!abortSignal?.aborted) {
      console.warn(
        '[rerank] failed, keeping fused order:',
        err instanceof Error ? err.name : 'unknown error'
      );
    }
    return null;
  }
}
