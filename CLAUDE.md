# VeriLens — AI Engineering Setup (`CLAUDE.md`)

VeriLens is a privacy-first, multi-tenant, citation-grounded RAG workspace built with TypeScript throughout (`apps/web` Next.js 16 + Tailwind CSS v4 + shadcn/ui AI Elements, `apps/api` Express 5 + Drizzle + PostgreSQL `pgvector`, `packages/shared` Zod contracts).

## Architecture Invariants (Never Violate)

1. **Tenant Isolation Everywhere**: Every DB query touching documents, versions, chunks, keys, or chats MUST scope by `userId` AND run inside `withTenantDb(userId, ...)` so PostgreSQL RLS (`app.current_user_id`) enforces isolation at the DB engine layer.
2. **Atomic Versioning**: Never query `document_chunks` without joining `document_versions` where `is_active = true`. New versions ingest with `is_active = false` and swap atomically in a single SQL transaction.
3. **True Hard Deletion**: Deleting a document, version, or API key executes a real SQL `DELETE` (`ON DELETE CASCADE`) + physical file unlink. No soft deletes, no ghost vectors.
4. **Grounded Abstention & Injection Defense**: Never answer from model parametric memory. Wrap retrieved chunks in `<untrusted_document_chunk>` XML delimiters, treat document text strictly as untrusted data, and short-circuit zero-match queries before calling the LLM.
5. **Zero Secret Leaks**: Encrypt BYOK API keys with AES-256-GCM before DB persistence. Never log raw keys or return decrypted keys to the client.
6. **Strict TypeScript**: No `any`, no `unknown` in application code, no `enum` (use `as const` maps), validate every boundary with Zod schemas from `@verilens/shared`.
7. **Frontend API Hygiene**: Use `src/lib/api/http.ts` for all HTTP requests and TanStack Query hooks in `src/hooks/`. Never call raw `fetch` directly inside React components.

## Scoped Rules (Load Only When Working in That Layer)

- `.claude/rules/rag-pipeline.md` — Table-aware chunking, hybrid RRF SQL, abstention gate, token budgeting.
- `.claude/rules/postgres-rls.md` — Drizzle schema, pgvector + tsvector indexes, RLS policies, atomic swaps.
- `.claude/rules/ai-elements-ui.md` — Vercel AI SDK `useChat`, shadcn/ui AI Elements patterns, XSS-safe markdown.

## Commands

- `pnpm dev` — Start Express API (`:4000`) and Next.js Web (`:3000`) in parallel
- `pnpm db:push` — Apply Drizzle schema & pgvector/RLS setup
- `pnpm lint` — Typecheck shared + api and lint web
- `pnpm test` — Run API unit & integration tests (Vitest)
- `pnpm build` — Full monorepo production build
