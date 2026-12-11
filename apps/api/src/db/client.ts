import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { sql } from 'drizzle-orm';
import pg from 'pg';
import { env } from '../config/env.js';
import * as schema from './schema.js';

const { Pool } = pg;

export const pool = new Pool({
  connectionString: env.DATABASE_URL,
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
