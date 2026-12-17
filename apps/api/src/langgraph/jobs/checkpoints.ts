import pg from 'pg';
import { PostgresSaver } from '@langchain/langgraph-checkpoint-postgres';
import { env } from '../../config/env.js';
import { normalizePgConnectionString } from '../../db/client.js';

/**
 * Checkpoints live in their own schema. It has no row-level security, so
 * nothing reads it except through a job found in the `jobs` table first.
 * The tables are created by `pnpm db:setup-checkpoints`, never at request time.
 */
export const CHECKPOINT_SCHEMA = 'langgraph_checkpoints';

const NAME_RE = /^[a-z_][a-z0-9_]{0,62}$/;

let runtimeSaver: PostgresSaver | null = null;

/** The saver the API uses. It never creates tables. */
export function getCheckpointer(): PostgresSaver {
  runtimeSaver ??= PostgresSaver.fromConnString(
    normalizePgConnectionString(env.DATABASE_URL),
    { schema: CHECKPOINT_SCHEMA }
  );
  return runtimeSaver;
}

/** Creates the schema and tables, then lets the runtime role use them. */
export async function setupCheckpointSchema(params: {
  adminUrl: string;
  runtimeRole: string;
  schema?: string;
}): Promise<void> {
  const schema = params.schema ?? CHECKPOINT_SCHEMA;
  if (!NAME_RE.test(schema) || !NAME_RE.test(params.runtimeRole)) {
    throw new Error('Schema and role names may only use lower-case letters, digits and underscores.');
  }
  const url = normalizePgConnectionString(params.adminUrl);
  const saver = PostgresSaver.fromConnString(url, { schema });
  try {
    await saver.setup();
  } finally {
    await saver.end();
  }
  const pool = new pg.Pool({ connectionString: url, max: 1 });
  try {
    await pool.query(`GRANT USAGE ON SCHEMA "${schema}" TO "${params.runtimeRole}"`);
    await pool.query(
      `GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA "${schema}" TO "${params.runtimeRole}"`
    );
  } finally {
    await pool.end();
  }
}

/** The user name inside a connection string, for the grant above. */
export function roleOf(connectionString: string): string {
  return decodeURIComponent(new URL(connectionString).username);
}
