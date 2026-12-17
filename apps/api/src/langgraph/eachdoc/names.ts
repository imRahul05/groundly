import type { DocumentResult } from './schemas.js';

function nameFrom(doc: DocumentResult, skip: Set<string>): string {
  const title = doc.ownTitle || '';
  const parties = doc.parties.filter((p) => !skip.has(p.trim().toLowerCase())).slice(0, 2).join(' and ');
  if (title && parties) {
    return `${title} (${parties})`;
  }
  return title || parties || doc.title;
}

/** How a contract is named for the writer: parties and own title, else the file name. */
export function displayName(doc: DocumentResult): string {
  return nameFrom(doc, new Set());
}

/** Fewer than this many documents: a shared party still tells them apart. */
const MIN_DOCUMENTS_TO_DROP_PARTIES = 3;

/**
 * Like `displayName`, but leaves out a party that is in more than half of the
 * documents: it adds nothing to tell them apart.
 */
export function makeNamer(docs: DocumentResult[]): (doc: DocumentResult) => string {
  const common = new Set<string>();
  if (docs.length >= MIN_DOCUMENTS_TO_DROP_PARTIES) {
    const counts = new Map<string, number>();
    for (const doc of docs) {
      for (const key of new Set(doc.parties.map((p) => p.trim().toLowerCase()))) {
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
    }
    for (const [key, count] of counts) {
      if (count > docs.length / 2) {
        common.add(key);
      }
    }
  }
  return (doc) => nameFrom(doc, common);
}

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'of', 'between', 'with', 'dated', 'agreement', 'contract', 'amendment',
  'addendum', 'letter', 'side', 'limited', 'ltd', 'inc', 'llc', 'llp', 'corp', 'pvt', 'private',
  'company', 'co', 'pdf', 'docx', 'md', 'txt', 'first', 'second', 'no', 'to', 'by', 'in', 'on',
]);

export function nameWords(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 2 && !STOP_WORDS.has(w) && !/^\d+$/.test(w));
}

/** Words that name a contract: its file name, own title and parties. */
export function contractWords(doc: DocumentResult): Set<string> {
  return new Set(nameWords([doc.title, doc.ownTitle, ...doc.parties].join(' ')));
}

/**
 * The contract an amendment points at, found by words they share. A word in
 * many contracts counts little (1 / number of contracts that use it). Two
 * contracts that tie, or a match with no distinctive word, give null.
 */
export function bestMatch(
  description: string,
  candidates: DocumentResult[]
): DocumentResult | null {
  const words = new Set(nameWords(description));
  const sets = candidates.map((c) => contractWords(c));
  const frequency = new Map<string, number>();
  for (const set of sets) {
    for (const w of set) {
      frequency.set(w, (frequency.get(w) ?? 0) + 1);
    }
  }
  const scored = candidates
    .map((doc, i) => {
      let score = 0;
      for (const w of sets[i] ?? []) {
        if (words.has(w)) {
          score += 1 / (frequency.get(w) ?? 1);
        }
      }
      return { doc, score };
    })
    .filter((x) => x.score >= 0.5)
    .sort((a, b) => b.score - a.score);
  const [top, next] = scored;
  if (!top || (next && Math.abs(next.score - top.score) < 1e-9)) {
    return null;
  }
  return top.doc;
}
