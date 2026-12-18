import crypto from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TokenUsageMetrics } from '@groundly/shared';
import { env } from '../config/env.js';
import { db, pool, withTenantDb } from '../db/client.js';
import { initializeDatabase } from '../db/setup.js';
import { conversations, messages, users } from '../db/schema.js';
import { loadUsageSummary, startOfUtcMonth } from '../services/usage-summary.js';
import { getDemoTokensPerAnswer } from '../services/demo-quota.js';

/** These tests create and delete accounts, so they only touch a local DB. */
async function isLocalDatabaseReady(): Promise<boolean> {
  const { hostname } = new URL(env.DATABASE_URL);
  if (!['localhost', '127.0.0.1'].includes(hostname)) return false;
  try {
    await db.execute(sql`SELECT 1`);
    return true;
  } catch {
    return false;
  }
}

const isReady = await isLocalDatabaseReady();

function usage(modelId: string, totalTokens: number, costUsd?: number): TokenUsageMetrics {
  return {
    inputTokens: totalTokens,
    outputTokens: 0,
    reasoningTokens: 0,
    contextChunkTokens: 0,
    totalTokens,
    contextWindow: 1_000_000,
    wasAbstained: false,
    modelId,
    ...(costUsd === undefined ? {} : { costUsd }),
  };
}

describe('startOfUtcMonth', () => {
  it('uses the UTC calendar month, whatever the local zone', () => {
    expect(startOfUtcMonth(new Date('2026-03-31T23:59:59Z')).toISOString()).toBe(
      '2026-03-01T00:00:00.000Z'
    );
    expect(startOfUtcMonth(new Date('2026-04-01T00:00:00Z')).toISOString()).toBe(
      '2026-04-01T00:00:00.000Z'
    );
  });
});

describe.skipIf(!isReady)('usage summary against a live database', () => {
  const createdUsers: string[] = [];

  async function createUser(): Promise<string> {
    const id = crypto.randomUUID();
    await db.insert(users).values({
      id,
      email: `usage-${id}@groundly.test`,
      name: 'Usage Test',
      passwordHash: 'unused',
    });
    createdUsers.push(id);
    return id;
  }

  async function addMessages(
    userId: string,
    rows: Array<{
      role: string;
      usage: TokenUsageMetrics | null | Record<string, unknown>;
      createdAt: Date;
    }>
  ): Promise<void> {
    await withTenantDb(userId, async (tx) => {
      const [conversation] = await tx
        .insert(conversations)
        .values({ userId, title: 'Chat' })
        .returning({ id: conversations.id });
      await tx.insert(messages).values(
        rows.map((row) => ({
          conversationId: conversation?.id ?? '',
          userId,
          role: row.role,
          content: 'SECRET text that must never be returned',
          usage: row.usage as TokenUsageMetrics | null,
          createdAt: row.createdAt,
        }))
      );
    });
  }

  beforeAll(async () => {
    await initializeDatabase();
  }, 60_000);

  afterAll(async () => {
    for (const id of createdUsers) {
      await withTenantDb(id, (tx) => tx.delete(users).where(eq(users.id, id)));
    }
    await pool.end();
  }, 60_000);

  const now = new Date('2026-05-15T12:00:00Z');

  it('returns zeros for a user with no messages', async () => {
    const userId = await createUser();
    const summary = await loadUsageSummary(userId, now);
    expect(summary.allTime).toEqual({ answers: 0, costUsd: 0, tokens: 0, unpricedAnswers: 0 });
    expect(summary.thisMonth).toEqual(summary.allTime);
    expect(summary.byModel).toEqual([]);
  });

  it('counts only this user, assistant rows with usage, and no text', async () => {
    const mine = await createUser();
    const other = await createUser();
    await addMessages(mine, [
      { role: 'assistant', usage: usage('gemini-3-flash', 1000, 0.01), createdAt: new Date('2026-05-10T00:00:00Z') },
      { role: 'assistant', usage: usage('gemini-3-flash', 500, 0.005), createdAt: new Date('2026-05-11T00:00:00Z') },
      { role: 'user', usage: usage('gemini-3-flash', 9999, 9), createdAt: new Date('2026-05-11T00:00:00Z') },
      { role: 'assistant', usage: null, createdAt: new Date('2026-05-12T00:00:00Z') },
    ]);
    await addMessages(other, [
      { role: 'assistant', usage: usage('gemini-3-flash', 7000, 5), createdAt: new Date('2026-05-10T00:00:00Z') },
    ]);

    const summary = await loadUsageSummary(mine, now);
    expect(summary.allTime.answers).toBe(2);
    expect(summary.allTime.costUsd).toBeCloseTo(0.015, 6);
    expect(summary.allTime.tokens).toBe(1500);
    expect(summary.byModel).toEqual([
      { modelId: 'gemini-3-flash', answers: 2, costUsd: expect.closeTo(0.015, 6), tokens: 1500 },
    ]);
    expect(JSON.stringify(summary)).not.toContain('SECRET');

    const theirs = await loadUsageSummary(other, now);
    expect(theirs.allTime.answers).toBe(1);
    expect(theirs.allTime.costUsd).toBeCloseTo(5, 6);
  });

  it('splits this month from all time at the UTC month boundary', async () => {
    const userId = await createUser();
    await addMessages(userId, [
      { role: 'assistant', usage: usage('a', 100, 1), createdAt: new Date('2026-04-30T23:59:59Z') },
      { role: 'assistant', usage: usage('a', 100, 2), createdAt: new Date('2026-05-01T00:00:00Z') },
    ]);
    const summary = await loadUsageSummary(userId, now);
    expect(summary.thisMonth.answers).toBe(1);
    expect(summary.thisMonth.costUsd).toBeCloseTo(2, 6);
    expect(summary.allTime.answers).toBe(2);
    expect(summary.allTime.costUsd).toBeCloseTo(3, 6);
  });

  it('counts answers without a recorded cost and survives odd old rows', async () => {
    const userId = await createUser();
    await addMessages(userId, [
      { role: 'assistant', usage: usage('old-model', 300), createdAt: new Date('2026-05-02T00:00:00Z') },
      { role: 'assistant', usage: usage('new-model', 200, 0.5), createdAt: new Date('2026-05-03T00:00:00Z') },
      { role: 'assistant', usage: { modelId: 'bare' }, createdAt: new Date('2026-05-04T00:00:00Z') },
    ]);
    const summary = await loadUsageSummary(userId, now);
    expect(summary.allTime.answers).toBe(3);
    expect(summary.allTime.unpricedAnswers).toBe(2);
    expect(summary.allTime.costUsd).toBeCloseTo(0.5, 6);
    expect(summary.allTime.tokens).toBe(500);
    expect(summary.byModel[0]?.modelId).toBe('new-model');
  });

  it('averages the free tokens per answer for this user only, skipping rows without them', async () => {
    const mine = await createUser();
    const other = await createUser();
    expect(await getDemoTokensPerAnswer(mine)).toBeNull();
    await addMessages(mine, [
      { role: 'assistant', usage: { ...usage('gemini-4-hydrogen', 5000), freeTokens: 3000 }, createdAt: new Date('2026-05-10T00:00:00Z') },
      { role: 'assistant', usage: { ...usage('gemini-4-hydrogen', 5000), freeTokens: 4001 }, createdAt: new Date('2026-05-11T00:00:00Z') },
      { role: 'assistant', usage: usage('gpt-own-key', 90_000), createdAt: new Date('2026-05-12T00:00:00Z') },
      { role: 'assistant', usage: { modelId: 'odd', freeTokens: 'lots' }, createdAt: new Date('2026-05-12T00:00:00Z') },
      { role: 'user', usage: { ...usage('gemini-4-hydrogen', 1), freeTokens: 99_999 }, createdAt: new Date('2026-05-12T00:00:00Z') },
    ]);
    await addMessages(other, [
      { role: 'assistant', usage: { ...usage('gemini-4-hydrogen', 1), freeTokens: 40_000 }, createdAt: new Date('2026-05-10T00:00:00Z') },
    ]);
    expect(await getDemoTokensPerAnswer(mine)).toBe(3501);
  });
});
