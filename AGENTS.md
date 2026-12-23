# Groundly — AI Agent Instructions (`AGENTS.md`)

Groundly is a privacy-first, multi-tenant, citation-grounded RAG workspace built with TypeScript throughout:
- `apps/web` — Next.js 16.5 (App Router, Turbopack), Tailwind CSS v4.3, shadcn/ui (`@base-ui/react`), TanStack Query v5, Vercel AI SDK (`@ai-sdk/react`)
- `apps/api` — Express 5, Drizzle ORM, PostgreSQL (`pgvector` + `tsvector` + RLS), LangGraph (`@langchain/langgraph`) for the steps of a turn, Vercel AI SDK (`ai`) for every model call, LlamaParse v2 (`@llamaindex/llama-cloud`), Deepgram `nova-3`
- `packages/shared` — Shared Zod schemas, constants (`as const` maps), model registry, and TypeScript contracts

## Architecture Invariants (Never Violate)

1. **Tenant Isolation Everywhere:** Every DB query touching documents, versions, chunks, keys, or conversations MUST scope by `userId` AND execute inside `withTenantDb(userId, ...)` so PostgreSQL `FORCE ROW LEVEL SECURITY` (`app.current_user_id`) enforces isolation at the database engine layer.
2. **Atomic Versioning:** Never query `document_chunks` without joining `document_versions` where `is_active = true`. New versions ingest with `is_active = false` and flip atomically in a single SQL transaction.
3. **True Hard Deletion:** Deleting a document, version, API key, conversation, or account runs a real SQL `DELETE` (`ON DELETE CASCADE`) plus physical S3/disk unlink. No soft deletes, no orphaned vectors.
4. **Grounded Abstention & Injection Defense:** Never answer from model parametric memory. Wrap retrieved passages in per-request nonce `<untrusted_document_chunk nonce="...">` XML delimiters, treat document text strictly as untrusted data, and short-circuit zero-match queries before calling the LLM.
5. **Zero Secret Leaks:** Encrypt persisted BYOK API keys with AES-256-GCM. Never log raw API keys, tokens, or decrypted values, and never return decrypted keys to the client.
6. **Strict TypeScript:** No `any`, no `unknown` in application code, no `enum` (use `as const` maps). Validate every external/API boundary with Zod schemas from `@groundly/shared`.
7. **Frontend State & API Hygiene:** Route all HTTP calls through `apps/web/src/lib/api/http.ts` and manage server state with TanStack Query hooks in `apps/web/src/hooks/` (for caching & in-flight deduplication). Never call raw `fetch` inside React components.
8. **SDK & UI Conventions:**
   - `@llamaindex/llama-cloud` `PollingOptions` (`pollingInterval`, `maxInterval`, `timeout`) uses **seconds**, not milliseconds; `parsing.create()` may return cached `status: 'COMPLETED'` immediately without firing a webhook.
   - `shadcn/ui` in `apps/web` uses `@base-ui/react` (`render={...}` and `delay`), not Radix `asChild` / `openDelay`.
   - **shadcn / AI Elements First (Never Reinvent UI Primitives):** Before writing any new UI primitive or AI chat pattern (sub-agent traces, chain of thought, plan, inline citations, sources, prompt input/attachments, model selector, dialogs, hover cards, alerts, radio groups, etc.), check `shadcn/ui` (`https://ui.shadcn.com/docs/components`) and `shadcn/ui` AI Elements (`https://ui.shadcn.com/docs/ai-elements`) first. Install and compose official registry items (`npx shadcn@latest add ...`) instead of hand-building and maintaining custom equivalents.

9. **One Engine, One Model Layer:** LangGraph (`apps/api/src/langgraph/`) runs every chat turn and long job. Nodes call models only through the ports in `langgraph/ports.ts`, which `langgraph/models.ts` implements with the AI SDK. Do not add LangChain model packages, and keep LangSmith tracing off (`langgraph/config.ts`).

## Scoped Domain Rules (Load Only When Relevant)

- [`.claude/rules/rag-pipeline.md`](./.claude/rules/rag-pipeline.md) — Table-aware chunking, hybrid RRF SQL, abstention gate, token budgeting.
- [`.claude/rules/postgres-rls.md`](./.claude/rules/postgres-rls.md) — Drizzle schema, `pgvector` + `tsvector` indexes, RLS policies, atomic swaps.
- [`.claude/rules/ai-elements-ui.md`](./.claude/rules/ai-elements-ui.md) — Vercel AI SDK `useChat`, Base UI AI Elements, XSS-safe Markdown.

## Verification Commands

```bash
pnpm dev     # Run Express API (:4000) and Next.js Web (:3000) in parallel
pnpm db:push # Apply Drizzle schema, pgvector HNSW/GIN indexes, and RLS policies
pnpm db:setup-checkpoints # Create LangGraph's checkpoint tables (long jobs only)
pnpm lint    # Typecheck @groundly/shared + @groundly/api, ESLint @groundly/web
pnpm test    # Run Vitest unit + live Neon RLS integration suite
pnpm build   # Full production build of shared, API, and web
pnpm eval    # Score answers end to end; uses a real model key (docs/evals.md)
```
