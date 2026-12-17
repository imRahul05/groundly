import { type CitationItem } from '@groundly/shared';
import { splitSentences } from './rag.js';

const MARKER_RE = /\[(\d+(?:\s*,\s*\d+)*)\](?!\()/g;
/** Share of a sentence's words that must appear in its passages to pass. */
const MIN_WORD_OVERLAP = 0.5;
const MIN_WORDS_TO_JUDGE = 4;
const MAX_CLAIMS_CHECKED = 6;

interface CitedClaim {
  text: string;
  passages: CitationItem[];
}

/** Words that carry meaning, cut to a stem so "renewed" matches "renewal". */
function contentStems(text: string): string[] {
  return (text.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? []).map((word) =>
    word.slice(0, 5)
  );
}

/**
 * Cited sentences whose wording barely overlaps the passages they cite. Most
 * answers have none, so most answers need no further check and cost nothing.
 */
export function findWeaklySupportedClaims(
  answer: string,
  citations: CitationItem[]
): CitedClaim[] {
  const byIndex = new Map(citations.map((c) => [c.index, c]));
  const weak: CitedClaim[] = [];

  for (const sentence of splitSentences(answer)) {
    const passages = [...sentence.matchAll(MARKER_RE)]
      .flatMap((match) => (match[1] ?? '').split(','))
      .flatMap((index) => byIndex.get(Number(index.trim())) ?? []);
    if (passages.length === 0) {
      continue;
    }
    const text = sentence
      .replace(MARKER_RE, '')
      .replace(/\s+([.,;:!?])/g, '$1')
      .replace(/\s+/g, ' ')
      .trim();
    const words = contentStems(text);
    if (words.length < MIN_WORDS_TO_JUDGE) {
      continue;
    }
    const source = new Set(
      passages.flatMap((p) =>
        contentStems(`${p.documentTitle} ${p.sectionPath ?? ''} ${p.content}`)
      )
    );
    const overlap =
      words.filter((word) => source.has(word)).length / words.length;
    if (overlap < MIN_WORD_OVERLAP) {
      weak.push({ text, passages: [...new Set(passages)] });
    }
  }
  return weak.slice(0, MAX_CLAIMS_CHECKED);
}
