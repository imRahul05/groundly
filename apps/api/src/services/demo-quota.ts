import { and, count, eq, gte, lt, sql } from 'drizzle-orm';
import { env } from '../config/env.js';
import { withTenantDb } from '../db/client.js';
import { messages, users } from '../db/schema.js';
import { UserFacingError } from '../lib/errors.js';

/**
 * Shared demo-key budget for chat. BYOK (session or vault) keys are never
 * metered. The budget is enforced in three steps so it holds under
 * concurrent requests and when a user stops a reply part-way:
 *
 * 1. `assertDemoChatAllowed` — cheap read before retrieval, so a user who is
 *    already over the limit does not spend demo embedding calls.
 * 2. `reserveDemoTokens` — one atomic UPDATE that books an estimate up front
 *    and only succeeds while the user is still under the cap.
 * 3. `settleDemoTokens` — swaps the estimate for the real usage when the
 *    answer finishes, or refunds it when the provider call failed. A reply
 *    the user stops keeps its reservation, so stopping early is never free.
 */

/** Allowance for system prompt, history and the answer on top of retrieved context. */
const RESERVATION_OVERHEAD_TOKENS = 2_000;

function demoTokenLimitMessage(used: number): string {
  return `Free demo token limit reached (${used.toLocaleString()} / ${env.DEMO_MAX_TOKENS_PER_USER.toLocaleString()} tokens used on Groundly's shared key). Add your own API key in API Keys for unlimited usage.`;
}

export async function assertDemoChatAllowed(userId: string): Promise<void> {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
  const { demoTokensUsed, recentMessageCount } = await withTenantDb(
    userId,
    async (tx) => {
      const [userRow] = await tx
        .select({ demoTokensUsed: users.demoTokensUsed })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1);

      const [countRow] = await tx
        .select({ value: count() })
        .from(messages)
        .where(
          and(
            eq(messages.userId, userId),
            eq(messages.role, 'user'),
            gte(messages.createdAt, since)
          )
        );

      return {
        demoTokensUsed: userRow?.demoTokensUsed ?? 0,
        recentMessageCount: Number(countRow?.value ?? 0),
      };
    }
  );

  if (demoTokensUsed >= env.DEMO_MAX_TOKENS_PER_USER) {
    throw new UserFacingError(demoTokenLimitMessage(demoTokensUsed), 429);
  }

  // The current question is already stored, hence `>` rather than `>=`.
  if (recentMessageCount > env.DEMO_MAX_MESSAGES_PER_DAY) {
    throw new UserFacingError(
      `Daily demo message limit reached (${env.DEMO_MAX_MESSAGES_PER_DAY} messages/day). Add your own API key in API Keys for unlimited chats.`,
      429
    );
  }
}

export function estimateDemoReservation(contextChunkTokens: number): number {
  return Math.max(0, Math.round(contextChunkTokens)) + RESERVATION_OVERHEAD_TOKENS;
}

/**
 * Atomically books `reservedTokens` against the user's demo budget.
 * Concurrent requests serialize on the user row, so a burst of parallel
 * questions cannot all slip past the cap.
 */
export async function reserveDemoTokens(
  userId: string,
  reservedTokens: number
): Promise<void> {
  const updated = await withTenantDb(userId, (tx) =>
    tx
      .update(users)
      .set({ demoTokensUsed: sql`${users.demoTokensUsed} + ${reservedTokens}` })
      .where(
        and(
          eq(users.id, userId),
          lt(users.demoTokensUsed, env.DEMO_MAX_TOKENS_PER_USER)
        )
      )
      .returning({ id: users.id })
  );

  if (updated.length === 0) {
    throw new UserFacingError(
      demoTokenLimitMessage(env.DEMO_MAX_TOKENS_PER_USER),
      429
    );
  }
}

/**
 * Replaces a reservation with the real usage (`actualTokens`), or refunds it
 * entirely when `actualTokens` is 0 after a provider failure.
 */
export async function settleDemoTokens(
  userId: string,
  reservedTokens: number,
  actualTokens: number
): Promise<void> {
  const delta = Math.round(actualTokens) - reservedTokens;
  if (delta === 0) {
    return;
  }
  await withTenantDb(userId, (tx) =>
    tx
      .update(users)
      .set({
        demoTokensUsed: sql`GREATEST(0, ${users.demoTokensUsed} + ${delta})`,
      })
      .where(eq(users.id, userId))
  );
}
