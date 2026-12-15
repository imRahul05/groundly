import { and, desc, eq, sql } from 'drizzle-orm';
import type { TenantDb } from '../db/client.js';
import { messages } from '../db/schema.js';

export interface NormalizedChatMessage {
  role: 'user' | 'assistant';
  text: string;
}

export interface ConversationHistory {
  /** Newest stored messages, oldest first. */
  turns: NormalizedChatMessage[];
  /** Messages in the conversation that are older than `turns`. */
  skippedCount: number;
}

const MIN_VERBATIM_MESSAGES = 4;
/**
 * Older messages are folded into a note this many at a time. Between folds the
 * history only grows at the end, so the provider can keep reusing its cache.
 */
const FOLD_STEP = 8;
const MAX_FOLDED_MESSAGES = 16;
/** Enough rows for the longest verbatim tail plus the folded note. */
const HISTORY_MESSAGES_LOADED =
  MIN_VERBATIM_MESSAGES + FOLD_STEP + MAX_FOLDED_MESSAGES;
const VERBATIM_CHAR_LIMIT = 1_200;
const FOLDED_CHAR_LIMIT = 160;

const ANAPHORA_REFERENCE_RE =
  /\b(it|its|that|those|they|them|the same|earlier|above|what about|how about|also apply|instead)\b/i;

const HISTORICAL_CONTEXT_NOTICE =
  '[Historical chat context — if superseded by newer active document versions in <untrusted_document_chunk>, ALWAYS trust the current active document chunks]';

export function extractTextFromIncomingMessage(msg: {
  content?: string;
  parts?: Array<{ type: string; text?: string }>;
}): string {
  if (msg.parts && msg.parts.length > 0) {
    const combined = msg.parts
      .filter((p) => p.type === 'text' && typeof p.text === 'string')
      .map((p) => p.text ?? '')
      .join('')
      .trim();
    if (combined.length > 0) {
      return combined;
    }
  }
  return (msg.content ?? '').trim();
}

/**
 * Loads the stored turns of a conversation, oldest first. History always
 * comes from the database rather than from the request body, so a client
 * cannot slip invented assistant turns into the prompt, and requests stay
 * small however long the chat gets.
 */
export async function loadConversationHistory(
  tx: TenantDb,
  conversationId: string,
  userId: string
): Promise<ConversationHistory> {
  const rows = await tx
    .select({
      role: messages.role,
      content: messages.content,
      total: sql<number>`count(*) over ()`.mapWith(Number),
    })
    .from(messages)
    .where(
      and(eq(messages.conversationId, conversationId), eq(messages.userId, userId))
    )
    .orderBy(desc(messages.createdAt))
    .limit(HISTORY_MESSAGES_LOADED);

  const turns = rows
    .reverse()
    .filter(
      (row): row is typeof row & { role: 'user' | 'assistant' } =>
        (row.role === 'user' || row.role === 'assistant') &&
        row.content.trim().length > 0
    )
    .map((row) => ({ role: row.role, text: row.content }));

  return { turns, skippedCount: (rows[0]?.total ?? 0) - rows.length };
}

/**
 * Deterministic zero-latency query expansion for true follow-up turns that lean
 * on pronouns or short elliptical references. Standalone questions (even short
 * ones mentioning "this policy" or "this document") pass through untouched so
 * earlier turns never pollute retrieval.
 */
export function buildRetrievalQuery(
  priorTurns: NormalizedChatMessage[],
  userQuery: string
): string {
  if (priorTurns.length === 0) {
    return userQuery;
  }

  const trimmed = userQuery.trim();
  const wordCount = trimmed.split(/\s+/).filter(Boolean).length;
  const isVeryShortEllipsis = wordCount <= 4;
  const isAnaphoricFollowUp =
    trimmed.length < 100 && ANAPHORA_REFERENCE_RE.test(trimmed);

  if (!isVeryShortEllipsis && !isAnaphoricFollowUp) {
    return userQuery;
  }

  const lastPriorUser = [...priorTurns]
    .reverse()
    .find((m) => m.role === 'user' && m.text.length > 0);

  if (!lastPriorUser) {
    return userQuery;
  }

  const priorContext = lastPriorUser.text
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);

  return `${trimmed} (prior context: ${priorContext})`;
}

/**
 * Passage numbers restart with every request, so an old "[3]" would point at
 * the wrong passage in the new one.
 */
function stripCitationMarkers(text: string): string {
  return text.replace(/\s*\[\d+(?:\s*,\s*\d+)*\](?!\()/g, '');
}

function clip(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, limit).trimEnd()}…` : text;
}

/**
 * Turns stored messages into prompt history: the latest ones nearly verbatim,
 * older ones folded into one short note.
 *
 * The result is plain text built only from the database, so it is the same
 * whichever model answered earlier turns and whichever model answers next.
 */
export function buildPromptHistory(
  history: ConversationHistory
): NormalizedChatMessage[] {
  const { turns, skippedCount } = history;
  if (turns.length === 0) {
    return [];
  }

  const total = skippedCount + turns.length;
  const foldEnd =
    Math.floor(Math.max(0, total - MIN_VERBATIM_MESSAGES) / FOLD_STEP) *
    FOLD_STEP;
  const splitAt = Math.max(0, foldEnd - skippedCount);
  const folded = turns.slice(
    Math.max(0, splitAt - MAX_FOLDED_MESSAGES),
    splitAt
  );
  const recent = turns.slice(splitAt);

  const note = [
    HISTORICAL_CONTEXT_NOTICE,
    ...folded.map(
      (m) =>
        `${m.role === 'user' ? 'Q' : 'A'}: ${clip(stripCitationMarkers(m.text).replace(/\s+/g, ' '), FOLDED_CHAR_LIMIT)}`
    ),
  ].join('\n');

  return mergeSameRole([
    { role: 'user', text: note },
    ...recent.map((m) => ({
      role: m.role,
      text: clip(
        m.role === 'assistant' ? stripCitationMarkers(m.text) : m.text,
        VERBATIM_CHAR_LIMIT
      ),
    })),
  ]);
}

/** Providers expect alternating roles; a failed turn can leave two in a row. */
function mergeSameRole(
  turns: NormalizedChatMessage[]
): NormalizedChatMessage[] {
  const merged: NormalizedChatMessage[] = [];
  for (const turn of turns) {
    const previous = merged.at(-1);
    if (previous?.role === turn.role) {
      previous.text = `${previous.text}\n\n${turn.text}`;
    } else {
      merged.push({ ...turn });
    }
  }
  return merged;
}
