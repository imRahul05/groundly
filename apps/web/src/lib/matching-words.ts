/** Pure helper for the "Why this passage" card: which question words the passage also contains. */

const COMMON_WORDS = new Set([
  'the', 'and', 'for', 'are', 'but', 'not', 'you', 'all', 'any', 'can', 'had',
  'her', 'was', 'one', 'our', 'out', 'has', 'have', 'been', 'from', 'that',
  'this', 'with', 'what', 'when', 'where', 'which', 'who', 'whom', 'whose',
  'why', 'how', 'does', 'did', 'will', 'would', 'should', 'could', 'about',
  'into', 'than', 'then', 'them', 'they', 'there', 'their', 'these', 'those',
  'your', 'yours', 'its', 'also', 'each', 'other', 'some', 'such', 'only',
  'more', 'most', 'many', 'much', 'may', 'must', 'shall', 'per', 'via', 'say',
  'tell', 'give', 'get', 'whats', 'between', 'under', 'over', 'after',
  'before', 'while', 'being', 'both', 'either', 'every', 'agreement',
]);

const MIN_WORD_LENGTH = 3;
const MAX_WORDS = 5;

function tokenize(text: string): string[] {
  return text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
}

/** Drops a plural "s" so "notices" finds "notice". */
function normalize(word: string): string {
  return word.length > 4 && word.endsWith('s') ? word.slice(0, -1) : word;
}

/**
 * Question words (ignoring common ones) that also appear in the passage, in
 * the order they were asked. Empty when nothing matches.
 */
export function findMatchingWords(question: string, passage: string): string[] {
  const inPassage = new Set(tokenize(passage).map(normalize));
  const found: string[] = [];
  for (const word of tokenize(question)) {
    if (word.length < MIN_WORD_LENGTH || COMMON_WORDS.has(word)) continue;
    if (inPassage.has(normalize(word)) && !found.includes(word)) {
      found.push(word);
    }
  }
  return found.slice(0, MAX_WORDS);
}
