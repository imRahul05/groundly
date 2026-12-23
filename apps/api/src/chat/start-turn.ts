import { and, desc, eq, inArray } from 'drizzle-orm';
import type { ScopedVersionRef } from '@groundly/shared';
import { withTenantDb } from '../db/client.js';
import { conversations, documents, documentVersions, messages } from '../db/schema.js';
import { loadConversationHistory, type ConversationHistory } from '../services/chat-history.js';
import {
  assertChatRateAllowed,
  loadChatUsage,
  type ChatUsage,
} from '../services/demo-quota.js';
import { loadTenantMeta, type TenantMeta } from '../services/tenant-meta.js';
import { loadVaultSnapshot, type VaultSnapshot } from '../services/vault.js';
import {
  hasExplicitVersionScope,
  loadScopedVersionRefs,
  normalizeVersionIds,
} from '../services/version-scope.js';

/** Titles the planner may see; it trims them to its own character budget. */
const MAX_ROUTER_DOC_TITLES = 50;

export interface StartedTurn {
  id: string;
  title: string;
  userMessageId: string;
  history: ConversationHistory;
  activeDocTitles: string[];
  /** Resolved version refs when the turn is pinned to explicit versions. */
  scopedVersions: ScopedVersionRef[];
  /**
   * Read in the same transaction, so the rest of the turn needs no
   * transaction of its own for them: the user's stored keys, their recent use
   * (this question included) and the size of the documents in scope.
   */
  vault: VaultSnapshot;
  usage: ChatUsage;
  tenantMeta: TenantMeta;
}

/**
 * Finds or creates the conversation and stores the user's message, and reads
 * everything else the turn needs from the database up front, all in one
 * transaction.
 */
export async function startTurn(params: {
  userId: string;
  conversationId: string | undefined;
  userQuery: string;
  documentIds: string[] | undefined;
  versionIds?: string[] | undefined;
}): Promise<StartedTurn> {
  const { userId, conversationId, userQuery, documentIds, versionIds } = params;

  return withTenantDb(userId, async (tx) => {
    const usage = await loadChatUsage(tx, userId);
    assertChatRateAllowed(usage);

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

    const normalizedVersionIds = normalizeVersionIds(versionIds);
    const isVersionScoped = hasExplicitVersionScope(normalizedVersionIds);
    const scopedVersions = isVersionScoped
      ? await loadScopedVersionRefs(
          tx,
          userId,
          normalizedVersionIds,
          MAX_ROUTER_DOC_TITLES
        )
      : [];
    const activeDocTitles = isVersionScoped
      ? scopedVersions.map(
          (ver) => `${ver.documentTitle} (v${ver.versionNumber})`
        )
      : (
          await tx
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
            .limit(MAX_ROUTER_DOC_TITLES)
        ).map((doc) => doc.title);

    const vault = await loadVaultSnapshot(tx, userId);
    const tenantMeta = await loadTenantMeta(
      tx,
      userId,
      documentIds,
      normalizedVersionIds.length > 0 ? normalizedVersionIds : undefined
    );

    return {
      id: conversation.id,
      title: conversation.title,
      userMessageId: insertedUserMsg.id,
      history,
      activeDocTitles,
      scopedVersions,
      vault,
      usage: { ...usage, questionsLastDay: usage.questionsLastDay + 1 },
      tenantMeta,
    };
  });
}
