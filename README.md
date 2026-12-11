# Groundly — Citation-Grounded Multi-Tenant RAG Workspace

Groundly lets users create private accounts, upload complex documents (contracts, policies, manuals, CSVs, and table-heavy PDFs), manage document versions atomically, and ask plain-language questions with verifiable page- and section-level citations.

Built from scratch in **TypeScript throughout** using **Next.js 16 + Tailwind CSS v4 + shadcn/ui AI Elements** on the frontend, an **Express 5** backend, **Vercel AI SDK** (model-agnostic with configurable reasoning/Chain of Thought), **PostgreSQL (`pgvector` + `tsvector` + Row-Level Security)**, **LlamaParse** (with local parser fallback), and **Deepgram `nova-3` STT**.

---

## Architecture Overview

```mermaid
flowchart TB
    Web["Next.js 16 + Tailwind v4 + shadcn/ui AI Elements + TanStack Query"]
    Proxy["Next.js /api/* Rewrites (Same-Origin HttpOnly Cookies)"]
    Api["Express 5 + TypeScript API (Auth, RLS Middleware, BYOK Vault, Ingestion, Hybrid RAG, STT)"]
    Db[("PostgreSQL (Neon or Docker pgvector) — RLS + HNSW + GIN tsvector")]
    Ext["External APIs (BYOK or Optional Demo Key: Gemini / OpenAI / Anthropic / LlamaParse / Deepgram)"]

    Web --> Proxy --> Api
    Api --> Db
    Api --> Ext
```

### How Each User Requirement Is Solved

1. **Verifiable Grounding & Abstention (*"A wrong answer is worse than no answer"*)**
   - Hybrid retrieval (`pgvector` cosine similarity + Postgres `tsvector` full-text search fused via Reciprocal Rank Fusion) runs strictly on active document versions.
   - An **Abstention Gate** short-circuits before calling the LLM whenever zero passages meet the relevance floor (**0 LLM tokens spent**).
   - Every factual claim requires inline `[N]` citations rendered as interactive hover cards + a slide-out **Source Inspector Drawer** showing exact document title, version (`v2`), page number, section path, retrieval scores, and verbatim Markdown table/text.
2. **Strict Privacy & Tenant Isolation (*"Nobody else should ever see them"*)**
   - **Google-only sign-in & automatic sign-up** via **Neon Managed Better Auth** (`@neondatabase/auth`), issuing short-lived Ed25519 JWTs verified by Express against Neon's public JWKS endpoint (`${NEON_AUTH_BASE_URL}/.well-known/jwks.json`).
   - Every tenant query executes inside `withTenantDb(userId, tx => ...)` which sets `SET LOCAL app.current_user_id` so **PostgreSQL Row-Level Security (RLS)** enforces isolation at the database engine level, in addition to explicit `WHERE user_id = $1` filters.
   - Raw uploaded files are stored privately per-user in **Neon Object Storage** (S3-compatible branched bucket via `@aws-sdk/client-s3`) with automatic local-disk fallback when S3 vars are unset.
3. **Atomic Document Versioning & Rollback (*"Can't have answers coming from the old one"*)**
   - First-class `documents` → `document_versions` (`is_active`) → `document_chunks`.
   - Uploading a file with the same filename (or clicking **New ver**) deduplicates identical SHA-256 uploads, locks the parent row (`FOR UPDATE`), and ingests `v2` with `is_active = false` while `v1` stays live. Once embeddings finish, a single ACID Postgres transaction flips `v1.is_active = false` and `v2.is_active = true` with a monotonic version guard. Any prior ready version can also be restored via 1-click **Restore as active**.
4. **Table-Heavy Long PDFs & Push Webhooks (*"Long PDFs full of tables, not neat text"*)**
   - Integrates **LlamaParse v2** (`@llamaindex/llama-cloud`) with **push webhooks on Vercel production** (HMAC-SHA256 `LC-Signature` + signed tenant correlation token, zero idle serverless wait) and automatic **1-second polling fallback** for localhost dev and ephemeral session-only BYOK keys. Immediately deletes remote LlamaCloud jobs after retrieval and falls back cleanly to built-in `unpdf` / `mammoth` / RFC-4180 CSV-to-Markdown parsing.
   - **Table-Aware Cross-Page Chunker** keeps tables intact up to 4,000 characters, splits giant multi-page tables *between rows* while repeating headers across page breaks, and preserves trailing prose overlap across pages.
   - **High-Throughput Indexing** runs parallel embedding batches (`100` chunks/batch, concurrency `4`) concurrently with time-bounded orientation generation, plus direct presigned S3 uploads for large files up to 20 MB.
5. **Untrusted Third-Party Documents & Post-Generation Verification (*"Half my documents were written by other people"*)**
   - **Security:** Magic-byte signature validation (`file-type`), per-request nonce XML prompt-injection sandboxing (`<untrusted_document_chunk nonce="...">`), strict instruction hierarchy, Markdown image/link sanitization, and **post-generation citation & number verification** (`verified` / `partial` / `ungrounded`).
   - **Orientation:** Auto-generates a sanitized summary + 3 starter suggestion prompts upon ingestion so users can explore unfamiliar documents immediately.
6. **True Hard Deletion (*"When I delete something, I expect it to be gone"*)**
   - Deleting a document, version, API key, conversation, or entire account executes an immediate SQL `DELETE` with `ON DELETE CASCADE` (removing chunks + vectors atomically) and unlinks physical files from disk.
7. **BYOK API Key Vault & 1-Click Delete**
   - Users can supply their own **Google Gemini, OpenAI, Anthropic, LlamaParse, or Deepgram** keys in two modes: **Encrypted at rest (AES-256-GCM)** or **Session-Only (tab memory only, zero DB persistence)** — and permanently delete any key in one click.
   - Supports optional server-side `DEMO_GOOGLE_API_KEY` so evaluators can test immediately without friction and switch to BYOK anytime.

---

## Running Locally

### Prerequisites
- Node.js `>= 22` and `pnpm >= 10`
- Either a **Neon Postgres** connection string (recommended — `pgvector` is built-in) **OR** Docker for local Postgres (`pgvector/pgvector:pg16`).

### Quick Start (Neon Full Platform)

```bash
# 1. Install dependencies
pnpm install

# 2. Configure environment
cp .env.example .env
cp .env.example apps/web/.env.local
# Fill in:
# - DATABASE_URL (Neon pooled Postgres URL)
# - NEON_AUTH_BASE_URL & NEON_AUTH_COOKIE_SECRET (Neon Console -> Better Auth -> Google enabled)
# - AWS_ENDPOINT_URL_S3, AWS_REGION, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, NEON_STORAGE_BUCKET (optional; falls back to local disk)
# - KEY_ENCRYPTION_SECRET (openssl rand -hex 32)
# - DEMO_GOOGLE_API_KEY (optional free-tier key; users can always BYOK & 1-click delete in UI)

# 3. Initialize database extensions, tables, HNSW/GIN indexes, and RLS policies
pnpm db:push

# 4. Start Express API (:4000) and Next.js Web (:3000) together
pnpm dev
```

Open **http://localhost:3000**, sign up, open **API Keys** (if no demo key was set in `.env`), upload a PDF/CSV/DOCX/MD, and start chatting.

### Verification Commands

```bash
pnpm lint   # Typecheck @verilens/shared + @verilens/api, ESLint @verilens/web
pnpm test   # Run Vitest suite (chunker, hybrid RRF, abstention, AES-256-GCM vault, magic bytes)
pnpm build  # Full production build of shared, Express API, and Next.js Web
```

---

## Key Architecture Decisions & Trade-Offs

1. **Single-Database PostgreSQL (`pgvector` + `tsvector` + RLS) vs. External Vector DB**
   - *Decision:* Keep metadata, versions, chunks, 1536-dim embeddings, and full-text search in one PostgreSQL database.
   - *Trade-off:* Slightly lower raw billion-scale throughput than dedicated Pinecone/Milvus clusters, in exchange for **ACID atomic version swaps, zero-ghost cascading hard deletes, SQL-level tenant RLS, and zero distributed sync bugs** — which directly address the hardest requirements of this product.
2. **Vercel AI SDK over LangChain**
   - *Decision:* Use Vercel AI SDK (`ai` + `@ai-sdk/react`) directly in Express (`pipeUIMessageStreamToResponse`) and Next.js (`useChat`).
   - *Trade-off:* Full token-level control, native Chain-of-Thought `reasoning` streams, zero hidden prompt wrappers, and 1:1 compatibility with `shadcn/ui` AI Elements.
3. **Hybrid BYOK Vault (Encrypted DB + Session-Only) + Optional Demo Key**
   - *Decision:* Let users bring their own keys (with 1-click delete) while supporting an optional server-side Google free-tier demo key and built-in local PDF/Browser Speech fallbacks.
   - *Trade-off:* Slight extra complexity in key resolution (`session header → encrypted DB → demo env`), massively better evaluator UX and security posture.

---

## What We Chose NOT to Build (and Why)

- **Redis / BullMQ background worker cluster:** For v1, Express runs async ingestion in-process with Postgres-persisted job states (`queued → parsing → chunking → embedding → ready`). Moving to a dedicated queue is straightforward once concurrent multi-hundred-page uploads scale up.
- **Cross-encoder reranker microservice:** Hybrid `pgvector` + `tsvector` RRF already delivers strong lexical+semantic recall for contracts and tables without adding a second paid API dependency or extra latency.
- **Multi-user shared workspaces / RBAC:** The brief emphasizes strict individual document privacy (*"Nobody else should ever see them"*), so single-tenant isolation with RLS was prioritized over team sharing.

---

## Biggest Product Risks

1. **Embedding-Space Consistency Across BYOK Providers:** Switching embedding models mid-corpus (e.g., Gemini embeddings for Doc A, OpenAI embeddings for Doc B) degrades cosine similarity. Groundly tracks `embedding_provider` on active document versions and strictly locks query/ingestion embeddings to the tenant's active provider, normalizing both to 1536 dimensions.
2. **Indirect Prompt Injection Arms Race:** Malicious third-party PDFs can attempt subtle social-engineering injections. XML delimiting, strict grounding rules, abstention gating, and zero write/exec tool access mitigate this strongly, though output verification remains an ongoing defense layer.
3. **Scanned / Image-Only PDFs Without LlamaParse:** Built-in `unpdf` extracts native text layers quickly at zero cost, but image-only scanned PDFs require OCR (solved by adding a free LlamaParse key in the Key Vault).
4. **Serverless Upload Payload Limits:** Deploying Express on Railway/Render avoids Vercel's 4.5 MB serverless body limit for large PDFs. If hosting Express on Vercel Functions, large files should switch to presigned client-direct uploads (Vercel Blob / S3).

---

## AI Setup

See [CLAUDE.md](./CLAUDE.md), scoped domain rules in `.claude/rules/`, and real debugging notes in [AI_LOG.md](./AI_LOG.md).

---

## License & Copyright

Required Notice: Copyright © 2026 Rahul (https://github.com/imRahul05/groundly)

This project is licensed under the **PolyForm Noncommercial License 1.0.0 (`PolyForm-Noncommercial-1.0.0`)** — see [LICENSE](./LICENSE) for the full text.

- **Technical Evaluation & Review Permitted:** Interviewers, recruiters, and technical reviewers (including employees of commercial organizations) are explicitly permitted to clone this repository, inspect the source code, build, and run it locally solely for evaluating the author's engineering work.
- **No Commercial or Production Business Use:** Companies and commercial entities may **not** use, deploy, integrate, rebrand, or incorporate this codebase (or derivatives of it) into any commercial product, paid service, or internal business system without prior written permission from the author.
