import type { CitationItem } from '@groundly/shared';
import { estimateTokenCount } from '../services/chunker.js';
import { sectionParentPath } from '../services/rag.js';
import type { FactStatus } from './schemas.js';

/** A passage found by any search; evidence only ever grows. */
export interface EvidencePassage {
  item: CitationItem;
  tokens: number;
}

export interface FactState {
  fact: string;
  status: FactStatus | 'unknown';
  /** Passages that state it; kept across rounds. */
  chunkIds: string[];
  /** For a missing fact: the search that may find it. */
  newSearch: string;
}

export function toEvidence(item: CitationItem): EvidencePassage {
  return { item, tokens: estimateTokenCount(item.content) };
}

/** Reducer: adds new passages behind the existing ones and drops nothing. */
export function mergeEvidence(
  existing: EvidencePassage[],
  added: EvidencePassage[]
): EvidencePassage[] {
  const seen = new Set(existing.map((p) => p.item.chunkId));
  const merged = [...existing];
  for (const passage of added) {
    if (!seen.has(passage.item.chunkId)) {
      seen.add(passage.item.chunkId);
      merged.push(passage);
    }
  }
  return merged;
}

export interface BudgetedEvidence {
  kept: EvidencePassage[];
  cut: EvidencePassage[];
  tokensBefore: number;
  tokensAfter: number;
}

/**
 * Applies the token budget. Nothing is dropped while the evidence fits. When
 * it does not, passages are ordered by how much the answer needs them:
 * 1. passages that state a found or conflicting fact,
 * 2. their neighbours: other passages of the same document and section,
 * 3. everything else, in search order,
 * and the budget cuts from the end. Kept passages keep their search order.
 */
export function fitEvidenceToBudget(
  evidence: EvidencePassage[],
  facts: FactState[],
  maxTokens: number
): BudgetedEvidence {
  const tokensBefore = evidence.reduce((sum, p) => sum + p.tokens, 0);
  if (tokensBefore <= maxTokens) {
    return { kept: evidence, cut: [], tokensBefore, tokensAfter: tokensBefore };
  }

  const factIds = new Set(
    facts
      .filter((f) => f.status === 'found' || f.status === 'conflicting')
      .flatMap((f) => f.chunkIds)
  );
  const direct = evidence.filter((p) => factIds.has(p.item.chunkId));
  const sections = new Set(
    direct.map(
      (p) => `${p.item.documentId}\u0000${sectionParentPath(p.item.sectionPath)}`
    )
  );
  const isDirect = (p: EvidencePassage) => factIds.has(p.item.chunkId);
  const isNeighbour = (p: EvidencePassage) =>
    sections.has(
      `${p.item.documentId}\u0000${sectionParentPath(p.item.sectionPath)}`
    );
  const ordered = [
    ...direct,
    ...evidence.filter((p) => !isDirect(p) && isNeighbour(p)),
    ...evidence.filter((p) => !isDirect(p) && !isNeighbour(p)),
  ];

  const keptIds = new Set<string>();
  let used = 0;
  for (const passage of ordered) {
    if (keptIds.size > 0 && used + passage.tokens > maxTokens) {
      break;
    }
    keptIds.add(passage.item.chunkId);
    used += passage.tokens;
  }
  return {
    kept: evidence.filter((p) => keptIds.has(p.item.chunkId)),
    cut: evidence.filter((p) => !keptIds.has(p.item.chunkId)),
    tokensBefore,
    tokensAfter: used,
  };
}

/** Re-numbers passages 1..n for the prompt, the way the native context does. */
export function numberCitations(passages: EvidencePassage[]): CitationItem[] {
  return passages.map((p, i) => ({ ...p.item, index: i + 1 }));
}
