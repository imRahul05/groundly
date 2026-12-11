# Groundly — Citation-Grounded Multi-Tenant RAG Workspace

Groundly is a private, multi-tenant document intelligence workspace where users upload complex documents (contracts, insurance policies, manuals, CSVs, and table-heavy PDFs), manage document versions atomically, and ask plain-language questions with verifiable page- and section-level citations.

**Live Demo:** https://verilens-neon.vercel.app
**Architecture & Diagrams:** [docs/architecture.md](./docs/architecture.md) · [Interactive Architecture Walkthrough](./docs/architecture.html)

---

## Quick Start

### Option 1: Try the Deployed App (Zero Setup)
Open **[https://verilens-neon.vercel.app](https://verilens-neon.vercel.app)**, sign in with Google, upload a PDF/DOCX/CSV/MD file, and ask questions immediately. A free-tier demo key is enabled for evaluation, or you can add your own keys in **API Keys** (encrypted at rest or session-only tab memory, 1-click delete).

### Option 2: Run Locally in One Command

**Prerequisites:** Node.js `>= 22`, `pnpm >= 10`, and a Neon Postgres URL (or Docker for `pgvector/pgvector:pg16`).

```bash
pnpm install
cp .env.example .env && cp .env.example apps/web/.env.local
# Fill in DATABASE_URL, NEON_AUTH_BASE_URL, NEON_AUTH_COOKIE_SECRET, KEY_ENCRYPTION_SECRET (and optional DEMO_GOOGLE_API_KEY)
pnpm db:push
pnpm dev
```

Starts Express API (`http://localhost:4000`) and Next.js Web (`http://localhost:3000`) together.

**Verification:**
```bash
pnpm lint   # Typecheck shared + api, ESLint web
pnpm test   # Vitest unit + live Neon PostgreSQL RLS integration suite (45 tests)
pnpm build  # Production build across shared, api, and web
```

---

## How It Works

Groundly is built in strict TypeScript across a `pnpm` monorepo (`apps/web` Next.js 16 + Tailwind v4 + shadcn/ui Base UI + TanStack Query v5, `apps/api` Express 5 + Drizzle + Vercel AI SDK, `packages/shared` Zod contracts). See [docs/architecture.md](./docs/architecture.md) for full diagrams and sequence flows.

- **Hybrid Grounded Retrieval & Abstention:** Combines `pgvector` cosine similarity (1536-dim HNSW) with Postgres `tsvector` full-text search via Reciprocal Rank Fusion strictly on `is_active = true` document versions. Weak/zero-match queries hit an **Abstention Gate** before calling the LLM (**0 tokens spent**).
- **Verifiable Citations & Post-Generation Checks:** Every factual claim cites inline `[N]` passages with hover previews, a slide-out **Source Inspector Drawer** (exact version, page, section breadcrumb, retrieval scores, verbatim table/passage), collapsible citation chips, and post-generation citation & figure verification.
- **Atomic Document Versioning & True Hard Deletes:** Uploading an updated file ingests `v2` (`is_active = false`) while `v1` stays live, then flips active pointers in one ACID Postgres transaction (with 1-click rollback). Deleting a document, version, key, chat, or account runs a real SQL `DELETE` (`ON DELETE CASCADE`) + S3/disk removal.
- **Table-Aware Parsing & Push Webhooks:** Uses LlamaParse v2 with **HMAC-verified push webhooks on Vercel production** (plus immediate cache-hit completion and a 15-second self-healing reconciler) and **1-second polling fallback locally**, paired with a cross-page table-aware chunker, parallel embedding batches (`100 × 4`), and built-in `unpdf`/`mammoth`/CSV fallbacks.
- **Privacy, RLS & Prompt-Injection Hardening:** Google OAuth via Neon Managed Better Auth (Ed25519 JWTs), `FORCE ROW LEVEL SECURITY` on all 6 tenant tables via `withTenantDb(userId, ...)`, private S3 object storage, AES-256-GCM / session-only BYOK Key Vault, magic-byte upload validation, and per-request nonce `<untrusted_document_chunk>` XML sandboxing.

---

## Key Decisions & Trade-Offs

1. **Single PostgreSQL (`pgvector` + `tsvector` + RLS) vs. Dedicated Vector DB (Pinecone/Qdrant):**
   - *Trade-off:* Gives up billion-vector horizontal sharding in exchange for **ACID atomic version swaps, zero-ghost cascading hard deletes, and database-enforced tenant RLS** — eliminating an entire class of distributed sync bugs where stale or deleted chunks leak into answers.
2. **Hybrid Push Webhooks (Prod) + Polling Fallback (Local) for LlamaParse:**
   - *Trade-off:* Slightly more orchestration (HMAC signature verification, signed tenant correlation token, cache-hit fast path, 15s reconciler) in exchange for **zero idle serverless execution time** during PDF parsing at scale while preserving zero-tunnel local development.
3. **Stepped Browser Polling (`3s → 5s → 8s`) vs. WebSockets/SSE for Document Status:**
   - *Trade-off:* 3–8 second UI status latency while a document is actively indexing, avoiding Vercel Serverless's lack of WebSockets and the compute/concurrency cost of holding long-lived SSE functions open across hundreds of concurrent uploads. Stops completely (`0` requests) once idle.
4. **Vercel AI SDK Directly vs. LangChain:**
   - *Trade-off:* Writing retrieval, RRF, prompting, and verification explicitly instead of using framework chains yields full token-level visibility, native Chain-of-Thought streaming, and zero hidden prompt wrappers.
5. **BYOK Vault (Encrypted or Session-Only) + Optional Demo Key:**
   - *Trade-off:* Extra key-resolution logic (`session header → encrypted DB → demo env`), enabling frictionless evaluation while giving privacy-conscious users 1-click key deletion or zero-persistence session mode.

---

## What We Chose Not to Build (and Why)

- **Dedicated Redis / BullMQ Worker Cluster:** Push webhooks + Postgres job states + the 15s reconciler handle asynchronous parsing cleanly without operating extra stateful infrastructure for v1.
- **External Cross-Encoder Reranker Service:** Hybrid `pgvector` + `tsvector` RRF already provides strong lexical + semantic recall for clauses, policy codes, and tables without adding latency or another paid API dependency.
- **Team Workspaces / Shared RBAC:** The product's primary privacy promise is strict single-user isolation (*"nobody else should ever see my documents"*), so airtight per-tenant RLS took precedence over collaborative sharing.
- **PDF Coordinate Bounding-Box Highlighting:** Page + section breadcrumb + verbatim rendered Markdown/table inspection works uniformly across PDF, DOCX, CSV, and Markdown without fragile PDF coordinate coupling.

---

## Biggest Product Risks

1. **Indirect Prompt Injection from Untrusted Third-Party Documents:** Malicious clauses embedded inside uploaded PDFs can attempt instruction hijacking. Mitigated via random-nonce XML delimiters, strict grounding rules, zero tool-execution permissions, and post-generation citation verification — but prompt injection remains an evolving defense problem.
2. **Embedding-Space Consistency Across BYOK Providers:** Mixing Gemini and OpenAI embeddings inside the same tenant corpus degrades cosine similarity. Groundly locks active corpus embeddings to the tenant's active provider and normalizes to 1536 dimensions, but switching embedding providers mid-corpus still requires re-indexing existing documents.
3. **External Parser / Webhook Availability & Scanned PDFs:** Third-party parsers can drop webhooks or serve cached completions without emitting events (mitigated via immediate cache-hit handling, a 15s reconciler, and local `unpdf` fallback). However, scanned image-only PDFs still degrade without an OCR-capable parser key.
4. **Serverless Burst Concurrency on Heavy Indexing:** Presigned S3 uploads bypass Vercel's 4.5 MB payload cap and push webhooks eliminate parse wait time, but extreme bursts of simultaneous multi-hundred-page embedding jobs would eventually motivate moving the embedding worker off serverless onto a dedicated queue.

---

## AI Setup & Where the AI Was Wrong

- **Agent Instructions:** [AGENTS.md](./AGENTS.md) (universal), [CLAUDE.md](./CLAUDE.md), [GEMINI.md](./GEMINI.md), and scoped domain rules in [`.claude/rules/`](./.claude/rules/).
- **Full Error & Catch Log:** See **[AI_LOG.md](./AI_LOG.md)** for every documented catch.
- **Highlight — LlamaCloud SDK Units & Cache-Hit Webhook Catch:** The AI initially passed `pollingInterval: 1500` and `timeout: 45_000` to `@llamaindex/llama-cloud` assuming milliseconds and blamed LlamaParse for 60s timeouts. Testing the same PDF directly on LlamaParse's web dashboard (~10–15s) and checking `PollingOptions` proved the SDK expects **seconds** (`1500s` = 25-minute sleep). After switching production to push webhooks, re-uploading the same PDF exposed a second blind spot: LlamaCloud returns cached `COMPLETED` jobs immediately without firing a webhook — leading to our cache-hit fast path and 15-second self-healing reconciler.

---

## License & Copyright

Required Notice: Copyright © 2026 Rahul (https://github.com/imRahul05/groundly)

Licensed under the **PolyForm Noncommercial License 1.0.0 (`PolyForm-Noncommercial-1.0.0`)** — see [LICENSE](./LICENSE).

- **Technical Evaluation & Review Permitted:** Interviewers, recruiters, and technical reviewers (including employees of commercial organizations) are explicitly permitted to clone this repository, inspect the source code, build, and run it locally solely to evaluate the author's engineering work.
- **No Commercial Use:** Commercial entities may **not** deploy, integrate, rebrand, or incorporate this codebase (or derivatives) into any commercial product, paid service, or internal business system without prior written permission.
