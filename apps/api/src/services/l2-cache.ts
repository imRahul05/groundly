import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/client.js';

const L2_TIMEOUT_MS = 1_200;

const cachedRowSchema = z.object({
  value: z.unknown(),
});

let tableReadyPromise: Promise<boolean> | null = null;

function isTestEnvironment(): boolean {
  return process.env.NODE_ENV === 'test' || Boolean(process.env.VITEST);
}

async function ensureL2Table(): Promise<boolean> {
  if (isTestEnvironment()) {
    return false;
  }
  if (!tableReadyPromise) {
    tableReadyPromise = db
      .execute(sql`
        CREATE TABLE IF NOT EXISTS groundly_ephemeral_cache (
          cache_key TEXT PRIMARY KEY,
          value JSONB NOT NULL,
          expires_at TIMESTAMPTZ NOT NULL
        )
      `)
      .then(() => true)
      .catch(() => {
        tableReadyPromise = null;
        return false;
      });
  }
  return tableReadyPromise;
}

/**
 * Reads a persisted L2 cache entry from Neon Postgres so warm web/URL caches
 * survive Vercel serverless cold starts. Fails open (returns null) if DB is
 * slow or unavailable.
 */
export async function getL2CacheEntry<T>(
  cacheKey: string,
  schema: z.ZodType<T>
): Promise<T | null> {
  if (!(await ensureL2Table())) {
    return null;
  }
  try {
    const result = await Promise.race([
      db.execute(sql`
        SELECT value
        FROM groundly_ephemeral_cache
        WHERE cache_key = ${cacheKey}
          AND expires_at > now()
        LIMIT 1
      `),
      new Promise<null>((resolve) =>
        setTimeout(() => resolve(null), L2_TIMEOUT_MS)
      ),
    ]);
    if (!result || result.rows.length === 0) {
      return null;
    }
    const row = cachedRowSchema.safeParse(result.rows[0]);
    if (!row.success) return null;
    const parsed = schema.safeParse(row.data.value);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/**
 * Best-effort async write-through to Neon Postgres L2 TTL cache.
 * Never blocks or throws on transient DB failures.
 */
export function setL2CacheEntry(
  cacheKey: string,
  value: object,
  ttlMs: number
): void {
  if (isTestEnvironment() || ttlMs <= 0) {
    return;
  }
  const expiresAt = new Date(Date.now() + ttlMs);
  const payload = JSON.stringify(value);
  void ensureL2Table().then((ready) => {
    if (!ready) return;
    return db
      .execute(sql`
        INSERT INTO groundly_ephemeral_cache (cache_key, value, expires_at)
        VALUES (${cacheKey}, ${payload}::jsonb, ${expiresAt.toISOString()}::timestamptz)
        ON CONFLICT (cache_key)
        DO UPDATE SET value = EXCLUDED.value, expires_at = EXCLUDED.expires_at
      `)
      .catch(() => undefined);
  });
}
