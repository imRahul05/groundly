# PostgreSQL, Neon & Row-Level Security Rules

- **Single Source of Truth**: Store documents, versions, chunks, `vector(1536)` embeddings, and `tsvector` indexes in PostgreSQL so versioning and hard deletion are 100% ACID.
- **Defense-in-Depth RLS**: Enable `ROW LEVEL SECURITY` on `user_api_keys`, `documents`, `document_versions`, `document_chunks`, `conversations`, and `messages`. Execute every tenant query inside `withTenantDb(userId, tx => ...)` which runs `SET LOCAL app.current_user_id = $userId`.
- **Atomic Version Swap**: Ingest new versions with `is_active = false`. Only after all chunks and embeddings succeed, flip previous active versions to `false` and the new version to `true` inside one transaction.
- **Citations Store Pointers**: `messages.citations` never holds passage text. Read it through `hydrateCitations`, and call `scrubOrphanedCitations` in the same transaction as any document or version delete.
- **New tables need `pnpm db:push` before deploy**: the runtime role may not own the schema. `demo_usage_ledger` has no RLS on purpose: it holds only keyed hashes and counters.
- **Cascading Hard Delete**: Use `ON DELETE CASCADE` on all child foreign keys. Deleting a document must immediately eliminate every version, chunk, and embedding row, followed by physical file removal.
