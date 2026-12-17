import { and, eq, sql } from 'drizzle-orm';
import type { UsageSummaryResponse, UsageTotals } from '@groundly/shared';
import { withTenantDb } from '../db/client.js';
import { messages } from '../db/schema.js';

/** First instant of the calendar month that contains `now`, in UTC. */
export function startOfUtcMonth(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

function emptyTotals(): UsageTotals {
  return { answers: 0, costUsd: 0, tokens: 0, unpricedAnswers: 0 };
}

/** Postgres returns numeric and bigint sums as strings; absent means 0. */
function toNumber(value: unknown): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

/**
 * What the user's saved answers cost, summed in SQL from `messages.usage`.
 * Only numbers and model ids leave this function, never message text.
 * "This month" is the calendar month in UTC, so it does not move with the
 * reader's time zone. Answers in deleted chats are gone and not counted.
 */
export async function loadUsageSummary(
  userId: string,
  now: Date = new Date()
): Promise<UsageSummaryResponse> {
  const monthStart = startOfUtcMonth(now);

  // jsonb_typeof guards old or odd rows: a field that is not a number is 0.
  const cost = sql`CASE WHEN jsonb_typeof(${messages.usage}->'costUsd') = 'number'
    THEN (${messages.usage}->>'costUsd')::numeric END`;
  const tokens = sql`CASE WHEN jsonb_typeof(${messages.usage}->'totalTokens') = 'number'
    THEN (${messages.usage}->>'totalTokens')::numeric ELSE 0 END`;

  const rows = await withTenantDb(userId, (tx) =>
    tx
      .select({
        modelId: sql<string>`coalesce(${messages.usage}->>'modelId', 'unknown')`,
        isThisMonth: sql<boolean>`${messages.createdAt} >= ${monthStart.toISOString()}::timestamptz`,
        answers: sql<string>`count(*)`,
        costUsd: sql<string>`coalesce(sum(${cost}), 0)`,
        tokens: sql<string>`coalesce(sum(${tokens}), 0)`,
        unpriced: sql<string>`count(*) filter (where ${cost} is null)`,
      })
      .from(messages)
      .where(
        and(
          eq(messages.userId, userId),
          eq(messages.role, 'assistant'),
          sql`${messages.usage} is not null`,
          sql`jsonb_typeof(${messages.usage}) = 'object'`
        )
      )
      // By column position: the month test is a query parameter, so it cannot be repeated by name.
      .groupBy(sql`1`, sql`2`)
  );

  const thisMonth = emptyTotals();
  const allTime = emptyTotals();
  const perModel = new Map<string, { answers: number; costUsd: number; tokens: number }>();

  for (const row of rows) {
    const answers = toNumber(row.answers);
    const costUsd = toNumber(row.costUsd);
    const tokenCount = Math.round(toNumber(row.tokens));
    const unpriced = toNumber(row.unpriced);
    const targets = row.isThisMonth ? [allTime, thisMonth] : [allTime];
    for (const totals of targets) {
      totals.answers += answers;
      totals.costUsd += costUsd;
      totals.tokens += tokenCount;
      totals.unpricedAnswers += unpriced;
    }
    const model = perModel.get(row.modelId) ?? { answers: 0, costUsd: 0, tokens: 0 };
    model.answers += answers;
    model.costUsd += costUsd;
    model.tokens += tokenCount;
    perModel.set(row.modelId, model);
  }

  return {
    thisMonth,
    allTime,
    byModel: [...perModel.entries()]
      .map(([modelId, totals]) => ({ modelId, ...totals }))
      .sort((a, b) => b.costUsd - a.costUsd || b.answers - a.answers),
  };
}
