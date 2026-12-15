import { and, desc, eq } from 'drizzle-orm';
import type { ModelMessage } from 'ai';
import type { TenantDb } from '../db/client.js';
import { messages } from '../db/schema.js';

export interface NormalizedChatMessage {
  role: 'user' | 'assistant';
  text: string;
}

/** Turns kept from the stored conversation when building the prompt. */
const HISTORY_TURNS_LOADED = 12;
const RECENT_TURNS_VERBATIM = 4;
const RECENT_TURN_CHAR_LIMIT = 600;
const OLDER_TURN_CHAR_LIMIT = 140;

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
): Promise<NormalizedChatMessage[]> {
  const rows = await tx
    .select({ role: messages.role, content: messages.content })
    .from(messages)
    .where(
      and(eq(messages.conversationId, conversationId), eq(messages.userId, userId))
    )
    .orderBy(desc(messages.createdAt))
    .limit(HISTORY_TURNS_LOADED);

  return rows
    .reverse()
    .filter(
      (row): row is { role: 'user' | 'assistant'; content: string } =>
        (row.role === 'user' || row.role === 'assistant') &&
        row.content.trim().length > 0
    )
    .map((row) => ({ role: row.role, text: row.content }));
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
 * Token-efficient history compaction: keeps the most recent turns verbatim
 * and folds older ones into a single short reference note.
 */
export function compactConversationHistory(
  priorTurns: NormalizedChatMessage[]
): ModelMessage[] {
  if (priorTurns.length === 0) {
    return [];
  }

  const toModelMessage = (m: NormalizedChatMessage): ModelMessage => ({
    role: m.role,
    content: m.text.slice(0, RECENT_TURN_CHAR_LIMIT),
  });

  if (priorTurns.length <= RECENT_TURNS_VERBATIM) {
    const mapped = priorTurns.map(toModelMessage);
    const firstMsg = mapped[0];
    if (firstMsg && firstMsg.role === 'user' && typeof firstMsg.content === 'string') {
      mapped[0] = {
        role: 'user',
        content: `${HISTORICAL_CONTEXT_NOTICE}\n${firstMsg.content}`,
      };
      return mapped;
    }
    return [{ role: 'user', content: HISTORICAL_CONTEXT_NOTICE }, ...mapped];
  }

  const older = priorTurns.slice(0, -RECENT_TURNS_VERBATIM);
  const recent = priorTurns.slice(-RECENT_TURNS_VERBATIM);
  const condensedOlder = older
    .map((m) => `${m.role === 'user' ? 'Q' : 'A'}: ${m.text.slice(0, OLDER_TURN_CHAR_LIMIT)}`)
    .join('\n');

  return [
    { role: 'user', content: `${HISTORICAL_CONTEXT_NOTICE}\n${condensedOlder}` },
    ...recent.map(toModelMessage),
  ];
}
