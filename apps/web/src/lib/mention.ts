/** Pure helpers for typing "@" in the question box to pick a document. */

export interface MentionTrigger {
  /** Index of the "@" in the text. */
  start: number;
  /** What was typed after it, up to the caret. */
  query: string;
}

const MAX_QUERY_LENGTH = 40;

/**
 * The "@word" the caret is inside, or null. An "@" only counts at the start of
 * the text or after whitespace, so an email address (a@b.com) or an "@" inside
 * a word never opens the list, and "@" followed by a space is just a character.
 */
export function findMentionTrigger(
  text: string,
  caret: number
): MentionTrigger | null {
  const lookBack = Math.max(0, caret - MAX_QUERY_LENGTH - 1);
  for (let i = caret - 1; i >= lookBack; i--) {
    const char = text[i];
    if (char === '\n') return null;
    if (char !== '@') continue;
    const before = i === 0 ? '' : (text[i - 1] ?? '');
    if (before !== '' && !/\s/.test(before)) return null;
    const query = text.slice(i + 1, caret);
    if (/^\s/.test(query)) return null;
    return { start: i, query };
  }
  return null;
}

/** The text with the "@query" removed, and where the caret goes. */
export function removeMention(
  text: string,
  trigger: MentionTrigger,
  caret: number
): { text: string; caret: number } {
  const before = text.slice(0, trigger.start);
  const after = text.slice(caret);
  // Keep one space between the words on either side.
  const needsSpace = before !== '' && !/\s$/.test(before) && after !== '' && !/^\s/.test(after);
  const joined = `${before}${needsSpace ? ' ' : ''}${after}`;
  return { text: joined, caret: before.length + (needsSpace ? 1 : 0) };
}

/** Titles containing every typed word, best (earliest) match first. */
export function filterByQuery<T extends { title: string }>(
  items: readonly T[],
  query: string
): T[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...items];
  return items
    .map((item) => ({ item, title: item.title.toLowerCase() }))
    .filter(({ title }) => words.every((word) => title.includes(word)))
    .sort((a, b) => a.title.indexOf(words[0] ?? '') - b.title.indexOf(words[0] ?? ''))
    .map(({ item }) => item);
}
