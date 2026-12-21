import crypto from 'node:crypto';
import { and, count, eq, gte, lt, sql } from 'drizzle-orm';
import { z } from 'zod';
import { env } from '../config/env.js';
import { db, withTenantDb, type TenantDb } from '../db/client.js';
import { demoUsageLedger, messages, users } from '../db/schema.js';
import { UserFacingError } from '../lib/errors.js';

/**
 * Shared demo-key budget for chat. BYOK (session or vault) keys are never
 * metered. The budget is enforced in three steps so it holds under
 * concurrent requests and when a user stops a reply part-way:
 *
 * 1. `assertDemoChatAllowed` — cheap check before retrieval, so a user who is
 *    already over the limit does not spend demo embedding calls. A chat turn
 *    reads what it needs with `loadChatUsage` in its first transaction.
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

/** What the chat limits need to know about a user's recent use. */
export interface ChatUsage {
  /** Questions asked in the last minute. */
  questionsLastMinute: number;
  /** Questions asked in the last 24 hours. */
  questionsLastDay: number;
  /** Shared-key tokens spent so far. */
  demoTokensUsed: number;
}

/**
 * Reads both question counts and the shared-key total in one query, in the
 * caller's transaction. The counts scan the same rows the burst limit alone
 * would, so this costs no more than that check did.
 */
export async function loadChatUsage(tx: TenantDb, userId: string): Promise<ChatUsage> {
  const now = Date.now();
  const minuteAgo = new Date(now - 60_000);
  const dayAgo = new Date(now - 24 * 60 * 60 * 1000);
  const [row] = await tx
    .select({
      questionsLastMinute: sql<number>`count(*) FILTER (WHERE ${messages.createdAt} >= ${minuteAgo})`.mapWith(Number),
      questionsLastDay: count(),
      demoTokensUsed: sql<number>`(SELECT ${users.demoTokensUsed} FROM ${users} WHERE ${users.id} = ${userId})`.mapWith(Number),
    })
    .from(messages)
    .where(
      and(
        eq(messages.userId, userId),
        eq(messages.role, 'user'),
        gte(messages.createdAt, dayAgo)
      )
    );
  return {
    questionsLastMinute: row?.questionsLastMinute ?? 0,
    questionsLastDay: row?.questionsLastDay ?? 0,
    demoTokensUsed: row?.demoTokensUsed ?? 0,
  };
}

/**
 * Throws when the shared key's token or daily message limit is reached.
 * `usage.questionsLastDay` must include the question being asked now.
 */
export function assertDemoChatAllowedFor(usage: ChatUsage): void {
  if (usage.demoTokensUsed >= env.DEMO_MAX_TOKENS_PER_USER) {
    throw new UserFacingError(demoTokenLimitMessage(usage.demoTokensUsed), 429);
  }
  if (usage.questionsLastDay > env.DEMO_MAX_MESSAGES_PER_DAY) {
    throw new UserFacingError(
      `Daily demo message limit reached (${env.DEMO_MAX_MESSAGES_PER_DAY} messages/day). Add your own API key in API Keys for unlimited chats.`,
      429
    );
  }
}

/** The same check for work that stores no question, such as a long job. */
export async function assertDemoChatAllowed(userId: string): Promise<void> {
  assertDemoChatAllowedFor(await withTenantDb(userId, (tx) => loadChatUsage(tx, userId)));
}

/**
 * About how many tokens one answer takes from the user's free allowance: the
 * average of answers that recorded it, or null before there are any.
 */
export async function getDemoTokensPerAnswer(userId: string): Promise<number | null> {
  return withTenantDb(userId, (tx) => loadDemoTokensPerAnswer(tx, userId));
}

/** `getDemoTokensPerAnswer` in the caller's transaction. */
export async function loadDemoTokensPerAnswer(
  tx: TenantDb,
  userId: string
): Promise<number | null> {
  const [row] = await tx
    .select({
      average: sql<string | null>`avg((${messages.usage} ->> 'freeTokens')::numeric)`,
    })
    .from(messages)
    .where(
      and(
        eq(messages.userId, userId),
        eq(messages.role, 'assistant'),
        // Odd or older rows without a numeric value are skipped, never cast.
        sql`jsonb_typeof(${messages.usage} -> 'freeTokens') = 'number'`
      )
    );
  const average = row?.average === null || row?.average === undefined ? NaN : Number(row.average);
  return Number.isFinite(average) && average >= 1 ? Math.round(average) : null;
}

/** Tokens the user may still spend on the shared key. */
export async function getRemainingDemoTokens(userId: string): Promise<number> {
  const used = await withTenantDb(userId, async (tx) => {
    const [row] = await tx
      .select({ demoTokensUsed: users.demoTokensUsed })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    return row?.demoTokensUsed ?? 0;
  });
  return Math.max(0, env.DEMO_MAX_TOKENS_PER_USER - used);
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
  if (settlementDelta(reservedTokens, actualTokens) === 0) {
    return;
  }
  await withTenantDb(userId, (tx) =>
    settleDemoTokensIn(tx, userId, reservedTokens, actualTokens)
  );
}

function settlementDelta(reservedTokens: number, actualTokens: number): number {
  return Math.round(actualTokens) - reservedTokens;
}

/**
 * `settleDemoTokens` in the caller's transaction, so a saved answer and what
 * it took from the allowance commit or roll back together.
 */
export async function settleDemoTokensIn(
  tx: TenantDb,
  userId: string,
  reservedTokens: number,
  actualTokens: number
): Promise<void> {
  const delta = settlementDelta(reservedTokens, actualTokens);
  if (delta === 0) {
    return;
  }
  await tx
    .update(users)
    .set({
      demoTokensUsed: sql`GREATEST(0, ${users.demoTokensUsed} + ${delta})`,
    })
    .where(eq(users.id, userId));
}

const TOTAL_PERIOD = 'total';

export const DEMO_DAILY_METRICS = {
  UPLOADS: 'uploads',
  VOICE: 'voice',
} as const;

type DemoDailyMetric =
  (typeof DEMO_DAILY_METRICS)[keyof typeof DEMO_DAILY_METRICS];

const DAILY_LIMITS: Record<
  DemoDailyMetric,
  { limit: () => number; noun: string; provider: string }
> = {
  [DEMO_DAILY_METRICS.UPLOADS]: {
    limit: () => env.DEMO_MAX_UPLOADS_PER_DAY,
    noun: 'uploads',
    provider: 'Google Gemini or OpenAI',
  },
  [DEMO_DAILY_METRICS.VOICE]: {
    limit: () => env.DEMO_MAX_VOICE_REQUESTS_PER_DAY,
    noun: 'voice requests',
    provider: 'Deepgram',
  },
};

/**
 * True when `demo_usage_ledger` is missing or not yet granted to this role,
 * i.e. the code was deployed before `pnpm db:push`. Sign-in and uploads must
 * keep working then; only these extra caps are off.
 */
function isLedgerUnavailable(error: unknown): boolean {
  const cause = error instanceof Error ? (error.cause ?? error) : error;
  const parsed = z.object({ code: z.string() }).safeParse(cause);
  const unavailable =
    parsed.success && ['42P01', '42501'].includes(parsed.data.code);
  if (unavailable) {
    console.error(
      '[demo-quota] demo_usage_ledger is not available. Run `pnpm db:push` to enable daily demo caps.'
    );
  }
  return unavailable;
}

/** Keyed hash, so the ledger cannot be matched to an email without the secret. */
export function demoSubjectHash(email: string): string {
  return crypto
    .createHmac('sha256', env.KEY_ENCRYPTION_SECRET)
    .update(`demo-subject:${email.trim().toLowerCase()}`)
    .digest('hex');
}

/**
 * Counts one use of a shared key against today's cap, atomically. Only call it
 * when the request will actually run on a demo key.
 */
export async function consumeDemoDailyAllowance(
  userId: string,
  metric: DemoDailyMetric
): Promise<void> {
  const { limit, noun, provider } = DAILY_LIMITS[metric];
  const [user] = await db
    .select({ email: users.email })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!user) {
    throw new UserFacingError('Account not found. Please sign in again.', 401);
  }

  const counted = await db
    .insert(demoUsageLedger)
    .values({
      subjectHash: demoSubjectHash(user.email),
      metric,
      period: new Date().toISOString().slice(0, 10),
      used: 1,
    })
    .onConflictDoUpdate({
      target: [
        demoUsageLedger.subjectHash,
        demoUsageLedger.metric,
        demoUsageLedger.period,
      ],
      set: { used: sql`${demoUsageLedger.used} + 1` },
      setWhere: lt(demoUsageLedger.used, limit()),
    })
    .returning({ used: demoUsageLedger.used })
    .catch((err: unknown) => {
      if (isLedgerUnavailable(err)) {
        return [{ used: 0 }];
      }
      throw err;
    });

  if (counted.length === 0) {
    throw new UserFacingError(
      `Daily limit for the shared key reached (${limit()} ${noun}/day). Add your own ${provider} key in API Keys to continue.`,
      429
    );
  }
}

/** Remembers spent allowance just before an account row is deleted. */
export async function saveDemoUsageForDeletedAccount(
  tx: TenantDb,
  userId: string
): Promise<void> {
  const [user] = await tx
    .select({
      email: users.email,
      tokens: users.demoTokensUsed,
      credits: users.demoLlamaparseCreditsUsed,
    })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!user) {
    return;
  }
  const subjectHash = demoSubjectHash(user.email);
  const rows = [
    { metric: 'tokens', used: user.tokens },
    { metric: 'llamaparse', used: user.credits },
  ].filter((row) => row.used > 0);
  if (rows.length === 0) {
    return;
  }
  try {
    // A savepoint, so a missing ledger cannot block deleting the account.
    await tx.transaction((savepoint) =>
      savepoint
        .insert(demoUsageLedger)
        .values(rows.map((row) => ({ subjectHash, period: TOTAL_PERIOD, ...row })))
        .onConflictDoUpdate({
          target: [
            demoUsageLedger.subjectHash,
            demoUsageLedger.metric,
            demoUsageLedger.period,
          ],
          set: { used: sql`GREATEST(${demoUsageLedger.used}, excluded.used)` },
        })
    );
  } catch (err) {
    if (!isLedgerUnavailable(err)) {
      throw err;
    }
  }
}

/** Allowance already spent by an earlier, deleted account with this email. */
export async function loadPriorDemoUsage(
  email: string
): Promise<{ demoTokensUsed: number; demoLlamaparseCreditsUsed: number }> {
  const rows = await db
    .select({ metric: demoUsageLedger.metric, used: demoUsageLedger.used })
    .from(demoUsageLedger)
    .where(
      and(
        eq(demoUsageLedger.subjectHash, demoSubjectHash(email)),
        eq(demoUsageLedger.period, TOTAL_PERIOD)
      )
    )
    .catch((err: unknown) => {
      if (isLedgerUnavailable(err)) {
        return [];
      }
      throw err;
    });
  const usedFor = (metric: string): number =>
    rows.find((row) => row.metric === metric)?.used ?? 0;
  return {
    demoTokensUsed: usedFor('tokens'),
    demoLlamaparseCreditsUsed: usedFor('llamaparse'),
  };
}

/**
 * Burst limit for chat. Counted in Postgres rather than in memory so it holds
 * across serverless instances, and it applies to personal keys too.
 * `usage` is read before the new question is stored.
 */
export function assertChatRateAllowed(usage: ChatUsage): void {
  if (usage.questionsLastMinute >= env.CHAT_MAX_MESSAGES_PER_MINUTE) {
    throw new UserFacingError(
      'You are sending messages very quickly. Wait a moment and try again.',
      429
    );
  }
}
