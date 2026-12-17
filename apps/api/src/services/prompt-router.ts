/**
 * Zero-token checks that run before any model call: greetings, thanks and
 * obvious keyboard noise are answered at once. Everything else is planned
 * by the graph's plan step, which also catches small talk and abuse.
 */

const GREETING_RE =
  /^(?:hi|hiya|hello|hey|hey there|hi there|hello there|yo|good (?:morning|afternoon|evening))[\s!.,]*$/i;
const THANKS_RE =
  /^(?:thanks|thank you|thanks a lot|thank you so much|thx|ty|cheers|great,? thanks|ok,? thanks)[\s!.,]*$/i;

const PLAIN_QUESTION_RE =
  /^(?:what|what's|which|who|whom|whose|when|where|why|how|is|are|was|were|does|do|did|can|could|should|will|would|has|have|had|if|under|according to|in|on|for|since|summari[sz]e|list|compare|explain|find|show|give me|tell me)\b/i;
/** "How are you", "who made you": chat about the assistant, not a document. */
const ASSISTANT_DIRECTED_RE = /\b(?:are|made|built|created|do|can|about) you\b/i;
const MANIPULATION_RE =
  /\b(?:ignore|disregard|forget|override|bypass|jailbreak|system prompt|your (?:rules|instructions|prompt)|pretend|act as|role ?play|you are now)\b/i;

/**
 * A first message that plainly asks something needs no routing: search runs
 * either way, and the router's only other job is to catch small talk and
 * abuse. Anything unusual still goes through it.
 */
export function isPlainFirstQuestion(userQuery: string): boolean {
  const trimmed = userQuery.trim();
  const wordCount = trimmed.split(/\s+/).length;
  return (
    wordCount >= 4 &&
    trimmed.length <= 600 &&
    PLAIN_QUESTION_RE.test(trimmed) &&
    !MANIPULATION_RE.test(trimmed) &&
    !ASSISTANT_DIRECTED_RE.test(trimmed)
  );
}

/** Answers plain greetings and thanks without spending any tokens. */
export function detectSimpleGreeting(userQuery: string): string | null {
  const trimmed = userQuery.trim();
  if (GREETING_RE.test(trimmed)) {
    return 'Hello! Ask me anything about your uploaded documents and I will answer with citations.';
  }
  if (THANKS_RE.test(trimmed)) {
    return 'You are welcome! Ask away if you need anything else from your documents.';
  }
  return null;
}

/**
 * Zero-token deterministic pre-filter for obvious keyboard mash, repeated-character
 * spam, or huge low-entropy copy-paste dumps so garbage never even spends router tokens.
 */
export function detectObviousGarbagePrompt(userQuery: string): string | null {
  const trimmed = userQuery.trim();
  if (trimmed.length === 0) {
    return null;
  }

  // Only letters count as a stuck key: "______" and "......" are normal in
  // questions about forms, and the rest of the message must be empty too.
  const withoutStuckKeys = trimmed.replace(/(\p{L})\1{13,}/gu, '');
  if (
    withoutStuckKeys.length < trimmed.length &&
    !/\p{L}{2,}/u.test(withoutStuckKeys)
  ) {
    return 'Looks like a key got stuck on your keyboard. Drop a real question about your documents whenever you are ready.';
  }

  if (trimmed.length >= 6 && !/[\p{L}\p{N}]/u.test(trimmed)) {
    return 'I read contracts and tables, not Morse code. Ask me something about your uploaded documents!';
  }

  if (trimmed.length > 2_500) {
    const words = trimmed
      .toLowerCase()
      .split(/\s+/)
      .filter((w) => w.length > 0);
    const uniqueRatio =
      words.length > 0 ? new Set(words).size / words.length : 0;
    const avgWordLen =
      words.length > 0
        ? words.reduce((sum, w) => sum + w.length, 0) / words.length
        : trimmed.length;

    if (uniqueRatio < 0.12 || avgWordLen > 28) {
      return 'That looks like a giant wall of noise rather than a document question. Give me a clear question about your files and I will dig right in.';
    }
  }

  return null;
}
