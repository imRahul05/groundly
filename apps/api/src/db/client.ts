import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { sql } from 'drizzle-orm';
import pg from 'pg';
import { env } from '../config/env.js';
import * as schema from './schema.js';

const { Pool } = pg;

const DEPRECATED_SSL_MODES = new Set(['prefer', 'require', 'verify-ca']);

/**
 * Promotes legacy `sslmode=prefer|require|verify-ca` params to `verify-full`
 * (which pg-connection-string already aliases them to) so pg v8 does not emit
 * deprecation warnings on Neon URLs, while leaving local non-SSL URLs and
 * explicit `uselibpqcompat=true` URLs untouched.
 */
export function normalizePgConnectionString(connectionString: string): string {
  try {
    const parsed = new URL(connectionString);
    const sslMode = parsed.searchParams.get('sslmode');
    if (
      sslMode &&
      DEPRECATED_SSL_MODES.has(sslMode) &&
      parsed.searchParams.get('uselibpqcompat') !== 'true'
    ) {
      parsed.searchParams.set('sslmode', 'verify-full');
      return parsed.toString();
    }
    return connectionString;
  } catch {
    return connectionString;
  }
}

export const pool = new Pool({
  connectionString: normalizePgConnectionString(env.DATABASE_URL),
  max: 10,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000,
});

export const db: NodePgDatabase<typeof schema> = drizzle(pool, { schema });

export type TenantDb = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Runs a database transaction scoped to a single authenticated tenant.
 * Sets `app.current_user_id` locally on the transaction so PostgreSQL
 * Row-Level Security (RLS) policies enforce hard isolation at the engine layer.
 */
export async function withTenantDb<T>(
  userId: string,
  operation: (tx: TenantDb) => Promise<T>
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT set_config('app.current_user_id', ${userId}, true)`
    );
    return operation(tx);
  });
}
