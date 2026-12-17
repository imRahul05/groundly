/** Pure: follow-up questions for the end of a chat, with no model call. */

const MAX_SUGGESTIONS = 3;

interface DocumentWithQuestions {
  id: string;
  activeVersion: { suggestedQuestions: string[] } | null;
}

function normalize(question: string): string {
  return question.trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Starter questions of the documents the answer cited, in the order they
 * were cited, leaving out any already asked in this chat. At most three.
 */
export function getAskNextSuggestions(
  citedDocumentIds: readonly string[],
  documents: readonly DocumentWithQuestions[],
  askedQuestions: readonly string[]
): string[] {
  const asked = new Set(askedQuestions.map(normalize));
  const suggestions: string[] = [];
  for (const id of citedDocumentIds) {
    const questions =
      documents.find((doc) => doc.id === id)?.activeVersion?.suggestedQuestions ?? [];
    for (const question of questions) {
      const key = normalize(question);
      if (asked.has(key) || suggestions.some((s) => normalize(s) === key)) continue;
      suggestions.push(question);
      if (suggestions.length === MAX_SUGGESTIONS) return suggestions;
    }
  }
  return suggestions;
}

const MAX_STARTERS = 4;

/** The first few starter questions across the given documents, without repeats. */
export function getStarterQuestions(
  documents: readonly DocumentWithQuestions[]
): string[] {
  const collected: string[] = [];
  for (const doc of documents) {
    for (const question of doc.activeVersion?.suggestedQuestions ?? []) {
      if (collected.length < MAX_STARTERS && !collected.includes(question)) {
        collected.push(question);
      }
    }
  }
  return collected;
}
