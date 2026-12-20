# Groundly

Groundly is a private document Q&A workspace built from scratch in TypeScript. Upload contracts, policies, manuals, or table-heavy PDFs, manage document versions cleanly, and ask plain-language questions with clickable page citations.

- **Live app:** https://verilens-neon.vercel.app
- **Full setup & troubleshooting:** [docs/setup.md](./docs/setup.md)
- **Architecture & diagrams:** [docs/architecture.md](./docs/architecture.md) · [Interactive diagram](./docs/architecture.html)
- **Full AI debugging log:** [AI_LOG.md](./AI_LOG.md)

---

## Running It

### Option 1: Use the deployed app (fastest)

Open **[https://verilens-neon.vercel.app](https://verilens-neon.vercel.app)** and sign in with Google. New accounts are created automatically.

A built-in starter allowance (`50,000` chat tokens on Gemini 4 Hydrogen and Gemini 3.5 Flash-Lite and `2,000` LlamaParse credits / `200` pages) is enabled so you can test right away. You can also add your own Google Gemini, Anthropic, OpenAI, NVIDIA Nemotron, DeepSeek, Kimi, Qwen, OpenRouter (and more), LlamaParse, or Deepgram keys in **API Keys** (AES-256-GCM encrypted or tab-only RAM, deletable in one click).

### Option 2: Run locally with Docker (zero credentials, no login)

```bash
docker compose up --build
```

Starts Postgres (`pgvector`), Express API (`:4000`), and Next.js (`:3000`) automatically in local sandbox mode (strictly disabled in production). Open **http://localhost:3000** (the landing page sends you on to the workspace at `/home`), paste any Gemini / OpenAI / Anthropic key in **API Keys**, and start testing.

### Option 3: Run locally with `pnpm dev`

See **[docs/setup.md](./docs/setup.md)** for full environment setup, or run `pnpm run doctor` for a color-coded health check of your toolchain, Docker, ports, and `.env` config.

```bash
pnpm install
cp .env.example .env && cp .env.example apps/web/.env.local
pnpm db:push
pnpm dev
```

```bash
pnpm run doctor # Color-coded local & Docker diagnostics
pnpm lint       # Typecheck shared + api, ESLint web
pnpm test       # API tests, including Postgres RLS isolation
pnpm build      # Production build for all packages
```

---

## How It Works

Groundly is a `pnpm` TypeScript monorepo: Next.js 16 + Tailwind v4 + TanStack Query on the frontend, Express 5 + Drizzle + Neon Postgres on the backend, and shared Zod schemas in `packages/shared`.

- **Ingestion & tables:** PDFs and DOCX files are uploaded to private S3 storage via presigned URLs and parsed with LlamaParse v2 (push webhooks in production, 1-second polling locally), with automatic fallback to local `unpdf` / `mammoth` parsers. A custom chunker preserves Markdown tables and headings across page breaks before embedding into 1536-dim vectors.
- **One question engine (LangGraph), any model (Vercel AI SDK):** [LangGraph](https://docs.langchain.com/oss/javascript/langgraph/overview) decides the steps of a turn: plan, search, check for gaps, answer, check the claims. The Vercel AI SDK makes every model call, so Gemini, Claude, GPT, Nemotron, DeepSeek, Kimi, Qwen and any model on OpenRouter or a self-hosted server share the same steps ([model providers](./docs/model-providers.md)). A question about one topic takes the short path. A question about every document ("compare all my contracts") reads each document separately, so none is skipped, and code does the sums and date maths.
- **Hybrid retrieval & citations:** Every focused question runs `pgvector` semantic search + Postgres `tsvector` keyword search combined with Reciprocal Rank Fusion, filtered strictly to `is_active = true` document versions. If retrieval scores are too weak, an abstention gate stops before calling the LLM. Answers stream with inline `[N]` citations that open the exact page, version, and verbatim source passage, followed by a post-generation check on citations and numbers.
- **Privacy, versioning & real deletes:** All 7 tenant tables enforce PostgreSQL `FORCE ROW LEVEL SECURITY` scoped per request via `withTenantDb(userId, ...)`. Uploading a newer version indexes `v2` in the background while `v1` stays live, then flips the active pointer in one SQL transaction. Deleting a document, version, chat, key, or account runs a real SQL `DELETE CASCADE` and removes the raw file from storage.
- **Groundly as a service (API and MCP):** Other apps call `POST /v1/answers` with a Groundly access key and get the same grounded answer, with citations, as the web chat (JSON or a server-sent event stream). AI assistants connect to the `/mcp` server, which offers `list_documents`, `search_documents` and `ask_documents`. Keys are made and revoked in Settings > Access keys, can be limited to some documents, and are stored only as a hash. See [docs/api-and-mcp.md](docs/api-and-mcp.md).
- **Untrusted document safety:** Uploads are validated by magic bytes, and retrieved chunks are wrapped in per-request random-nonce `<untrusted_document_chunk>` tags with strict grounding instructions so malicious text inside third-party PDFs cannot hijack the prompt.

---

## Decisions & Trade-Offs

- **Single Postgres (`pgvector` + `tsvector` + RLS) instead of Pinecone/Qdrant:**
  I gave up massive multi-billion-vector horizontal sharding so that document metadata, chunks, embeddings, and user isolation live in one ACID database. Version swaps are atomic, deletes leave zero orphan vectors, and tenant isolation is enforced by Postgres itself rather than by remembering a filter in every query.

- **LlamaParse push webhooks in production + polling locally:**
  Webhooks add extra moving parts (HMAC verification, signed tenant tokens, a cache-hit fast path, and a 15-second reconciler), but they keep Vercel serverless functions from sitting idle waiting for slow PDF parses while keeping local dev zero-tunnel.

- **Stepped status polling (`3s → 5s → 8s`) instead of WebSockets/SSE:**
  Upload status has a few seconds of delay while indexing, which is fine for PDF processing and avoids holding long-lived serverless connections open. Polling stops completely once no document is in progress.

- **LangGraph for the steps, Vercel AI SDK for the models:**
  Search alone missed documents when a question needed the same fact from all of them. Reading each document separately needs parallel workers, retries, and jobs that can pause and resume, which LangGraph provides. I use only LangGraph and its Postgres checkpointer. LangChain's model packages are not used: the AI SDK already covers streaming, caching, reasoning and cost for three providers. Retrieval, prompts and verification stay plain TypeScript. LangSmith tracing is switched off in code, so document text is never sent there.

- **Model-independent BYOK vault + capped starter demo keys:**
  Supporting encrypted DB keys, RAM-only session keys, and server demo keys adds key-resolution logic, but lets evaluators test immediately while letting real users bring any provider they prefer.

---

## What I Chose Not to Build (and Why)

- **Redis / BullMQ worker cluster:** Push webhooks, Postgres status transitions, and a lightweight reconciler handle async parsing cleanly without operating extra infrastructure for v1.
- **Separate cross-encoder reranker:** Hybrid `pgvector` + `tsvector` RRF already handles policy codes, numbers, and tables well without adding latency or another external API dependency.
- **A screen for long jobs:** The API can read up to 200 documents in a job that pauses for approval and resumes after a restart (`/api/jobs`). The chat covers up to 25 documents per question, and there is no job screen yet.
- **Team workspaces & shared folders:** The core promise is strict privacy (*"nobody else should ever see my documents"*), so airtight single-tenant RLS came before collaboration features.
- **PDF bounding-box highlights:** Rendering the exact page number, section heading, and verbatim passage/table works consistently across PDF, DOCX, CSV, and Markdown without brittle coordinate mapping.

---

## Biggest Risks I See

1. **Indirect prompt injection from third-party files:** Random-nonce XML delimiters, zero tool permissions, and post-generation checks reduce the risk, but prompt injection in RAG is still an active cat-and-mouse problem.
2. **Mixing embedding providers in one workspace:** Comparing Gemini and OpenAI embeddings in the same corpus degrades similarity scores. Groundly locks active embeddings to the tenant's active provider, so switching embedding providers later requires re-indexing.
3. **Scanned PDFs without OCR credits:** If a user's LlamaParse credits run out and they don't add their own key, uploads fall back to local `unpdf`, which works well for digital PDFs but degrades on image-only scans.
4. **Heavy serverless burst traffic:** Presigned S3 uploads and webhooks remove most Vercel bottlenecks, but extreme bursts of simultaneous multi-hundred-page embedding jobs would eventually warrant moving indexing to a dedicated worker queue.

---

## AI Setup & One Place the AI Was Wrong

- **Setup:** [AGENTS.md](./AGENTS.md) (mirrored in [CLAUDE.md](./CLAUDE.md) and [GEMINI.md](./GEMINI.md)) holds the core invariants, and [`.claude/rules/`](./.claude/rules/) scopes domain-specific rules for RAG, Postgres RLS, and UI primitives. Every milestone was gated on `pnpm lint`, `pnpm test`, and `pnpm build`.
- **Where the AI was wrong (and how I caught it):** When wiring up `@llamaindex/llama-cloud`, the AI passed `pollingInterval: 1500` and `timeout: 45_000`, assuming milliseconds. Uploads started hitting Vercel's 60-second timeout, and the AI blamed LlamaParse for being slow. I uploaded the exact same PDF on LlamaParse's own dashboard, saw it finish in ~12 seconds, and checked the SDK's `PollingOptions` types—the SDK expects **seconds** (`1500s` was a 25-minute sleep). Fixing the units, adding a regression test, and later catching LlamaCloud's silent cache-hit webhook behavior are all documented in [AI_LOG.md](./AI_LOG.md).

---

## License

Copyright © 2026 Rahul (https://github.com/imRahul05/groundly).

Licensed under the **PolyForm Noncommercial License 1.0.0** — see [LICENSE](./LICENSE). Technical evaluation, cloning, building, and running locally for interview review are explicitly permitted; commercial use requires written permission.
