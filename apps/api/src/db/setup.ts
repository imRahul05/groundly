import { drizzle } from 'drizzle-orm/node-postgres';
import { sql } from 'drizzle-orm';
import pg from 'pg';
import { z } from 'zod';
import { env } from '../config/env.js';
import { db, normalizePgConnectionString, pool } from './client.js';

const roleCheckRowSchema = z.object({
  rolsuper: z.boolean().optional(),
  rolbypassrls: z.boolean().optional(),
  is_owner: z.boolean().nullable().optional(),
});

type AdminDb = Pick<typeof db, 'execute'>;

/**
 * Passages are read by position within a version (neighbours, openings,
 * document text windows), so chunks are indexed on (version_id, chunk_index).
 * That index also serves every lookup by version alone, so the older
 * (version_id) index is dropped once the new one is valid.
 *
 * Built CONCURRENTLY so uploads keep writing while it builds. A build that
 * was interrupted leaves an invalid index that IF NOT EXISTS would keep for
 * good, so it is dropped first, unless another instance is building it now.
 */
async function ensureChunkPositionIndex(adminDb: AdminDb): Promise<void> {
  await adminDb.execute(sql`
    DO $$
    BEGIN
      IF EXISTS (
        SELECT 1
        FROM pg_index i
        JOIN pg_class c ON c.oid = i.indexrelid
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
          AND c.relname = 'doc_chunks_version_chunk_idx'
          AND NOT i.indisvalid
          AND NOT EXISTS (
            SELECT 1 FROM pg_stat_progress_create_index p
            WHERE p.index_relid = c.oid
          )
      ) THEN
        DROP INDEX public.doc_chunks_version_chunk_idx;
      END IF;
    END $$;
  `);
  await adminDb.execute(sql`
    CREATE INDEX CONCURRENTLY IF NOT EXISTS doc_chunks_version_chunk_idx
    ON document_chunks (version_id, chunk_index)
  `);
  await adminDb.execute(sql`
    DO $$
    BEGIN
      IF EXISTS (
        SELECT 1
        FROM pg_index i
        JOIN pg_class c ON c.oid = i.indexrelid
        JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'public'
          AND c.relname = 'doc_chunks_version_chunk_idx'
          AND i.indisvalid
      ) THEN
        DROP INDEX IF EXISTS public.doc_chunks_version_idx;
      END IF;
    END $$;
  `);
}

export async function initializeDatabase(): Promise<void> {
  const migrationPool = env.MIGRATION_DATABASE_URL
    ? new pg.Pool({
        connectionString: normalizePgConnectionString(env.MIGRATION_DATABASE_URL),
        max: 2,
      })
    : null;
  const adminDb = migrationPool ? drizzle(migrationPool) : db;

  try {
    // If running at runtime under a least-privilege NOBYPASSRLS role without
    // MIGRATION_DATABASE_URL, verify the tables exist and skip privileged DDL.
    const roleCheck = await adminDb.execute(sql`
      SELECT r.rolsuper, r.rolbypassrls,
        (SELECT pg_get_userbyid(c.relowner) = current_user
         FROM pg_class c
         JOIN pg_namespace n ON n.oid = c.relnamespace
         WHERE n.nspname = 'public' AND c.relname = 'documents'
         LIMIT 1) AS is_owner
      FROM pg_roles r WHERE r.rolname = current_user
    `);
    const parsedRole = roleCheckRowSchema.safeParse(roleCheck.rows[0]);
    const roleRow = parsedRole.success ? parsedRole.data : undefined;
    if (
      roleRow &&
      roleRow.is_owner === false &&
      !roleRow.rolsuper &&
      !migrationPool
    ) {
      return;
    }

    await adminDb.execute(sql`CREATE EXTENSION IF NOT EXISTS vector`);
    await adminDb.execute(sql`CREATE EXTENSION IF NOT EXISTS pgcrypto`);

  await adminDb.execute(sql`
    CREATE TABLE IF NOT EXISTS users (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      email text NOT NULL UNIQUE,
      name text NOT NULL,
      password_hash text NOT NULL,
      demo_tokens_used integer NOT NULL DEFAULT 0,
      demo_llamaparse_credits_used integer NOT NULL DEFAULT 0,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await adminDb.execute(sql`
    ALTER TABLE users
    ADD COLUMN IF NOT EXISTS demo_tokens_used integer NOT NULL DEFAULT 0
  `);
  await adminDb.execute(sql`
    ALTER TABLE users
    ADD COLUMN IF NOT EXISTS demo_llamaparse_credits_used integer NOT NULL DEFAULT 0
  `);

  await adminDb.execute(sql`
    CREATE TABLE IF NOT EXISTS demo_usage_ledger (
      subject_hash text NOT NULL,
      metric text NOT NULL,
      period text NOT NULL,
      used integer NOT NULL DEFAULT 0,
      PRIMARY KEY (subject_hash, metric, period)
    )
  `);

  await adminDb.execute(sql`
    CREATE TABLE IF NOT EXISTS user_api_keys (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      provider text NOT NULL,
      encrypted_key text NOT NULL,
      iv text NOT NULL,
      auth_tag text NOT NULL,
      key_hint text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await adminDb.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS user_api_keys_user_provider_idx
    ON user_api_keys (user_id, provider)
  `);

  // Groundly access keys for the /v1 API and MCP. Looked up by hash before
  // the tenant is known, so this table is deliberately outside RLS; it holds
  // no document data.
  await adminDb.execute(sql`
    CREATE TABLE IF NOT EXISTS access_keys (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name text NOT NULL,
      key_prefix text NOT NULL,
      key_hash text NOT NULL,
      scopes jsonb NOT NULL DEFAULT '[]'::jsonb,
      document_ids jsonb,
      last_used_at timestamptz,
      revoked_at timestamptz,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await adminDb.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS access_keys_hash_idx ON access_keys (key_hash)
  `);
  await adminDb.execute(sql`
    CREATE INDEX IF NOT EXISTS access_keys_user_idx ON access_keys (user_id)
  `);

  await adminDb.execute(sql`
    CREATE TABLE IF NOT EXISTS documents (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title text NOT NULL,
      canonical_filename text NOT NULL,
      mime_type text NOT NULL,
      active_version_id uuid,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await adminDb.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS documents_user_canonical_idx
    ON documents (user_id, canonical_filename)
  `);
  await adminDb.execute(sql`
    CREATE INDEX IF NOT EXISTS documents_user_idx ON documents (user_id)
  `);

  await adminDb.execute(sql`
    CREATE TABLE IF NOT EXISTS document_versions (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      document_id uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
      user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      version_number integer NOT NULL,
      status text NOT NULL DEFAULT 'queued',
      parser_used text NOT NULL DEFAULT 'local',
      llama_job_id text,
      embedding_provider text,
      embedding_model text,
      page_count integer NOT NULL DEFAULT 0,
      chunk_count integer NOT NULL DEFAULT 0,
      token_count integer NOT NULL DEFAULT 0,
      table_count integer NOT NULL DEFAULT 0,
      file_size_bytes integer NOT NULL DEFAULT 0,
      file_hash text NOT NULL,
      storage_path text NOT NULL,
      summary text,
      suggested_questions jsonb NOT NULL DEFAULT '[]'::jsonb,
      is_active boolean NOT NULL DEFAULT false,
      error_message text,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await adminDb.execute(sql`
    ALTER TABLE document_versions
    ADD COLUMN IF NOT EXISTS llama_job_id text
  `);
  // Lets a question size its documents from the versions alone (see the
  // backfill after document_chunks).
  await adminDb.execute(sql`
    ALTER TABLE document_versions
    ADD COLUMN IF NOT EXISTS token_count integer NOT NULL DEFAULT 0
  `);
  await adminDb.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS doc_versions_doc_ver_idx
    ON document_versions (document_id, version_number)
  `);
  await adminDb.execute(sql`
    CREATE INDEX IF NOT EXISTS doc_versions_user_active_idx
    ON document_versions (user_id, is_active)
  `);

  await adminDb.execute(sql`
    CREATE TABLE IF NOT EXISTS document_chunks (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      version_id uuid NOT NULL REFERENCES document_versions(id) ON DELETE CASCADE,
      document_id uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
      user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      chunk_index integer NOT NULL,
      page_number integer NOT NULL DEFAULT 1,
      section_path text NOT NULL DEFAULT 'Document',
      chunk_type text NOT NULL DEFAULT 'text',
      content text NOT NULL,
      token_count integer NOT NULL DEFAULT 0,
      embedding vector(1536),
      search_vector tsvector GENERATED ALWAYS AS (
        to_tsvector('english', coalesce(section_path, '') || ' ' || coalesce(content, ''))
      ) STORED,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await ensureChunkPositionIndex(adminDb);
  await adminDb.execute(sql`
    CREATE INDEX IF NOT EXISTS doc_chunks_user_doc_idx ON document_chunks (user_id, document_id)
  `);
  await adminDb.execute(sql`
    CREATE INDEX IF NOT EXISTS doc_chunks_fts_idx ON document_chunks USING GIN (search_vector)
  `);
  await adminDb.execute(sql`
    CREATE INDEX IF NOT EXISTS doc_chunks_embedding_hnsw_idx
    ON document_chunks USING hnsw (embedding vector_cosine_ops)
  `);

  // Versions ingested before token_count existed. Cheap once done: only
  // versions still at 0 are summed, through the (version_id, chunk_index) index.
  await adminDb.execute(sql`
    UPDATE document_versions dv
    SET token_count = COALESCE((
      SELECT sum(c.token_count)::int
      FROM document_chunks c
      WHERE c.version_id = dv.id
    ), 0)
    WHERE dv.token_count = 0
      AND dv.chunk_count > 0
  `);

  await adminDb.execute(sql`
    CREATE TABLE IF NOT EXISTS conversations (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      title text NOT NULL DEFAULT 'New Conversation',
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await adminDb.execute(sql`
    CREATE INDEX IF NOT EXISTS conversations_user_idx ON conversations (user_id)
  `);

  await adminDb.execute(sql`
    CREATE TABLE IF NOT EXISTS messages (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      conversation_id uuid NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
      user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role text NOT NULL,
      content text NOT NULL,
      reasoning text,
      citations jsonb NOT NULL DEFAULT '[]'::jsonb,
      trace jsonb NOT NULL DEFAULT '[]'::jsonb,
      usage jsonb,
      confidence text,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await adminDb.execute(sql`
    CREATE INDEX IF NOT EXISTS messages_conversation_idx
    ON messages (conversation_id, created_at)
  `);
  await adminDb.execute(sql`
    CREATE INDEX IF NOT EXISTS messages_user_idx ON messages (user_id)
  `);

  await adminDb.execute(sql`
    CREATE TABLE IF NOT EXISTS jobs (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      status text NOT NULL DEFAULT 'planning',
      question text NOT NULL,
      model_id text NOT NULL,
      reasoning text NOT NULL,
      scope_document_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
      document_ids jsonb NOT NULL DEFAULT '[]'::jsonb,
      fields jsonb NOT NULL DEFAULT '[]'::jsonb,
      total integer NOT NULL DEFAULT 0,
      done integer NOT NULL DEFAULT 0,
      estimate jsonb,
      review jsonb NOT NULL DEFAULT '[]'::jsonb,
      result jsonb,
      usage jsonb NOT NULL DEFAULT '{"tokens":0,"costUsd":0}'::jsonb,
      error_message text,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await adminDb.execute(sql`
    ALTER TABLE jobs
    ADD COLUMN IF NOT EXISTS usage jsonb NOT NULL DEFAULT '{"tokens":0,"costUsd":0}'::jsonb
  `);
  await adminDb.execute(sql`
    CREATE INDEX IF NOT EXISTS jobs_user_idx ON jobs (user_id, created_at)
  `);

  // Defense-in-depth Row-Level Security (RLS) on every tenant table
  const tenantTables = [
    'user_api_keys',
    'documents',
    'document_versions',
    'document_chunks',
    'conversations',
    'messages',
    'jobs',
  ];

  for (const table of tenantTables) {
    await adminDb.execute(
      sql.raw(`ALTER TABLE ${table} ENABLE ROW LEVEL SECURITY`)
    );
    await adminDb.execute(
      sql.raw(`ALTER TABLE ${table} FORCE ROW LEVEL SECURITY`)
    );
    // Atomically create or update the RLS policy without ever dropping it,
    // preventing a concurrent setup run or interrupted deploy from leaving a
    // FORCE RLS table with zero policies (which silently denies all rows).
    await adminDb.execute(
      sql.raw(`
        DO $$
        BEGIN
          IF EXISTS (
            SELECT 1
            FROM pg_policies
            WHERE schemaname = 'public'
              AND tablename = '${table}'
              AND policyname = 'tenant_isolation_policy'
          ) THEN
            EXECUTE 'ALTER POLICY tenant_isolation_policy ON ${table}
              USING (user_id::text = current_setting(''app.current_user_id'', true))
              WITH CHECK (user_id::text = current_setting(''app.current_user_id'', true))';
          ELSE
            BEGIN
              EXECUTE 'CREATE POLICY tenant_isolation_policy ON ${table}
                USING (user_id::text = current_setting(''app.current_user_id'', true))
                WITH CHECK (user_id::text = current_setting(''app.current_user_id'', true))';
            EXCEPTION
              WHEN duplicate_object THEN
                NULL;
            END;
          END IF;
        END $$;
      `)
    );
  }

  // Idempotently backfill historical demo usage for existing users who haven't added BYOK keys.
  // Uses GREATEST() so reruns never double-count and deleted chats/docs never lower a user's counter.
  await adminDb.execute(sql`
    UPDATE users u
    SET demo_tokens_used = GREATEST(
      u.demo_tokens_used,
      COALESCE((
        SELECT SUM(COALESCE((m.usage->>'totalTokens')::int, 0))::int
        FROM messages m
        WHERE m.user_id = u.id
          AND m.role = 'assistant'
          AND m.usage IS NOT NULL
      ), 0)
    )
    WHERE NOT EXISTS (
      SELECT 1
      FROM user_api_keys k
      WHERE k.user_id = u.id
        AND k.provider IN ('google', 'openai', 'anthropic')
    )
  `);

  await adminDb.execute(sql`
    UPDATE users u
    SET demo_llamaparse_credits_used = GREATEST(
      u.demo_llamaparse_credits_used,
      COALESCE((
        SELECT SUM(dv.page_count)::int * ${env.LLAMAPARSE_CREDITS_PER_PAGE}
        FROM document_versions dv
        WHERE dv.user_id = u.id
          AND dv.parser_used = 'llamaparse'
      ), 0)
    )
    WHERE NOT EXISTS (
      SELECT 1
      FROM user_api_keys k
      WHERE k.user_id = u.id
        AND k.provider = 'llamaparse'
    )
  `);
  } finally {
    if (migrationPool) {
      await migrationPool.end();
    }
  }
}

const entryArg = process.argv[1];
const isDirectExecution =
  typeof entryArg === 'string' &&
  (entryArg.endsWith('setup.ts') || entryArg.endsWith('setup.js'));

if (isDirectExecution) {
  initializeDatabase()
    .then(() => {
      console.log('Groundly database initialized (pgvector, tsvector, HNSW, RLS).');
      return pool.end();
    })
    .catch((error: Error) => {
      console.error('Database initialization failed:', error.message);
      process.exit(1);
    });
}
