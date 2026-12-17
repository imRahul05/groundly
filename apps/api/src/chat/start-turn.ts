import { and, desc, eq, inArray } from 'drizzle-orm';
import { withTenantDb } from '../db/client.js';
import { conversations, documents, documentVersions, messages } from '../db/schema.js';
import { loadConversationHistory, type ConversationHistory } from '../services/chat-history.js';
import { assertChatRateAllowed } from '../services/demo-quota.js';

/** Titles the planner may see; it trims them to its own character budget. */
const MAX_ROUTER_DOC_TITLES = 50;

export interface StartedTurn {
  id: string;
  title: string;
  userMessageId: string;
  history: ConversationHistory;
  activeDocTitles: string[];
}

/** Finds or creates the conversation and stores the user's message. */
export async function startTurn(params: {
  userId: string;
  conversationId: string | undefined;
  userQuery: string;
  documentIds: string[] | undefined;
}): Promise<StartedTurn> {
  const { userId, conversationId, userQuery, documentIds } = params;

  return withTenantDb(userId, async (tx) => {
    await assertChatRateAllowed(tx, userId);

    const [existing] = conversationId
      ? await tx
          .select({ id: conversations.id, title: conversations.title })
          .from(conversations)
          .where(
            and(
              eq(conversations.id, conversationId),
              eq(conversations.userId, userId)
            )
          )
          .limit(1)
      : [];

    let conversation = existing;
    let history: ConversationHistory = { turns: [], skippedCount: 0 };
    if (conversation) {
      history = await loadConversationHistory(tx, conversation.id, userId);
      await tx
        .update(conversations)
        .set({ updatedAt: new Date() })
        .where(eq(conversations.id, conversation.id));
    } else {
      [conversation] = await tx
        .insert(conversations)
        .values({ userId, title: userQuery.slice(0, 64) })
        .returning({ id: conversations.id, title: conversations.title });
    }
    if (!conversation) {
      throw new Error('Failed to create conversation');
    }

    const [insertedUserMsg] = await tx
      .insert(messages)
      .values({
        conversationId: conversation.id,
        userId,
        role: 'user',
        content: userQuery,
      })
      .returning({ id: messages.id });
    if (!insertedUserMsg) {
      throw new Error('Failed to persist user message');
    }

    const activeDocs = await tx
      .select({ title: documents.title })
      .from(documents)
      .innerJoin(
        documentVersions,
        eq(documentVersions.id, documents.activeVersionId)
      )
      .where(
        and(
          eq(documents.userId, userId),
          eq(documentVersions.userId, userId),
          eq(documentVersions.isActive, true),
          eq(documentVersions.status, 'ready'),
          ...(documentIds && documentIds.length > 0
            ? [inArray(documents.id, documentIds)]
            : [])
        )
      )
      .orderBy(desc(documents.updatedAt))
      .limit(MAX_ROUTER_DOC_TITLES);

    return {
      id: conversation.id,
      title: conversation.title,
      userMessageId: insertedUserMsg.id,
      history,
      activeDocTitles: activeDocs.map((doc) => doc.title),
    };
  });
}
