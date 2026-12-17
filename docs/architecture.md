# Groundly — System Architecture & Engineering Deep Dive

> For an interactive visual walkthrough, open [architecture.html](./architecture.html) in a browser.

---

## 1. High-Level System Topology

```mermaid
flowchart TB
    Web["Next.js 16 + Tailwind v4 + shadcn/ui (Base UI) + TanStack Query v5"]
    Proxy["Next.js /api/* Rewrites (Same-Origin Cookies + Bearer JWT)"]
    Api["Express 5 + TypeScript API (Auth, RLS, BYOK Vault, Ingestion, Webhooks, Hybrid RAG, STT)"]
    Db[("PostgreSQL (Neon) — pgvector HNSW + GIN tsvector + FORCE RLS")]
    S3[("Neon Object Storage (S3-Compatible, Private per-user keys)")]
    Llama["LlamaParse v2 (Push Webhooks in Prod / 1s Polling Locally)"]
    LLM["Vercel AI SDK (Gemini / OpenAI / Anthropic) + Deepgram nova-3"]

    Web --> Proxy --> Api
    Api --> Db
    Api --> S3
    Api <--> Llama
    Api --> LLM
```

---

## 2. Document Ingestion: Hybrid Push Webhooks + Local Polling Fallback

Large files (`> 4 MB`, up to `20 MB`) upload directly from the browser to private S3 via presigned PUT URLs (`POST /api/documents/presign` → `PUT` to S3 → `POST /api/documents/commit`) to stay well under Vercel Serverless's 4.5 MB request body ceiling.

The document viewer reads originals the other way: `GET /api/documents/:id/versions/:versionId/file-link` checks ownership and returns a signed link that expires after 60 seconds. The browser downloads the file straight from storage and draws PDF pages itself.

```mermaid
sequenceDiagram
    participant Browser
    participant API as Express API (Vercel / Local)
    participant S3 as Neon Object Storage
    participant Llama as LlamaCloud Parse v2
    participant DB as Neon Postgres (RLS)

    Browser->>API: Upload PDF (direct or presigned S3 commit)
    API->>DB: Lock doc row (FOR UPDATE), insert version vN (is_active=false)
    API->>S3: Store private raw file (SHA-256 deduplicated)

    alt Production HTTPS + Persisted/Demo LlamaParse Key
        API->>Llama: parsing.create(file, webhook_url + signed tenant token)
        alt Cache Hit (job.status === "COMPLETED")
            API->>Llama: Fetch parsed Markdown immediately
            API->>DB: Chunk + parallel embed (100x4) + atomic active flip
        else Async Processing
            API-->>Browser: 202 Accepted (status: parsing)
            Llama->>API: POST /api/webhooks/llamaparse (HMAC LC-Signature)
            API->>DB: Verify signature & token, chunk + parallel embed + atomic flip
        end
        Note over API,Llama: 15s self-healing reconciler catches dropped/missed webhooks
    else Localhost Dev or Session-Only BYOK Key
        API->>Llama: parsing.parse(pollingInterval: 1s, maxInterval: 3s, timeout: 120s)
        API->>DB: Chunk + parallel embed + atomic active flip
    end

    Note over API,Llama: Remote LlamaCloud job deleted immediately after Markdown retrieval
```

### Key Ingestion Engineering Details
- **Table-Aware Cross-Page Chunker:** Keeps Markdown tables intact up to 4,000 chars, splits oversized multi-page tables *between rows* while repeating header rows across chunks, carries trailing prose overlap across page breaks, and strips raw inline markdown (`**...**`) from section breadcrumbs.
- **High-Throughput Indexing:** Parallel embedding batches (`100` chunks/batch, concurrency `4`) run concurrently with time-bounded orientation summary + starter-question generation (`8s` timeout), with batched DB inserts (`150` rows/batch).
- **Zero-Cost Local Fallback:** If no LlamaParse key is configured or LlamaCloud fails, ingestion falls back cleanly to built-in `unpdf`, `mammoth` (DOCX), RFC-4180 CSV-to-Markdown, or plain UTF-8 text extraction.

---

## 3. Atomic Document Versioning & Rollback

```mermaid
stateDiagram-v2
    [*] --> queued: Upload v2 (v1 remains is_active=true)
    queued --> parsing
    parsing --> chunking
    chunking --> embedding
    embedding --> ready: Single ACID TX flips v1=false, v2=true
    parsing --> failed: Retryable without affecting live v1
    embedding --> failed: Retryable without affecting live v1
    ready --> ready: 1-click "Restore as active" swaps atomically
```

- Every RAG retrieval query joins `document_chunks` with `document_versions` where `is_active = true`.
- While `v2` is parsing or embedding, queries continue answering cleanly from `v1` — chunks from two versions are **never mixed**.
- Deleting a document or version executes a real SQL `DELETE` (`ON DELETE CASCADE`) plus physical S3/disk removal — zero soft-delete tombstones, zero orphaned vectors.

---

## 4. Hybrid Grounded RAG & Security Pipeline

```mermaid
flowchart LR
    Q["User Question"] --> E["Embed Query (1536d)"]
    Q --> Plan["Search plan (section names, up to 8 extra searches)"]
    Plan --> E
    Plan --> L
    E --> V["pgvector HNSW Top-K"]
    Q --> L["Postgres tsvector GIN Top-K"]
    V --> RRF["Reciprocal Rank Fusion (RRF)"]
    L --> RRF
    RRF --> Gate{"Evidence Floor Met?"}
    Gate -- "No" --> Abstain["Abstain (0 LLM Tokens)"]
    Gate -- "Yes" --> Complete["Complete small sections and short documents"]
    Complete --> Sandbox["Nonce XML Sandbox (<untrusted_document_chunk nonce='...'>)"]
    Sandbox --> Stream["Vercel AI SDK Stream (CoT + Cited Answer)"]
    Stream --> Verify["Post-Generation Citation & Number Verifier"]
```

- **Search Plan:** A small model reads the question and the section names and writes one extra search per missing fact, in the document's own terms. Each extra search keeps its best passage.
- **Complete Context:** Short documents and small sections are added whole, so an exception or an order of steps next to a matching clause is not missed.
- **Abstention Gate:** Short-circuits before invoking the LLM whenever retrieval falls below the similarity/RRF floor (`0` LLM tokens spent).
- **Prompt Injection Defense:** Retrieved passages are wrapped in per-request random nonce XML tags, separated strictly from system instructions, with zero write/exec tool access and Markdown link/image sanitization.
- **Post-Generation Verification:** Checks every `[N]` reference against the retrieved set and flags unverified numerical figures or uncited factual claims (`verified` / `partial` / `ungrounded`).

---

## 5. Multi-Tenant Isolation (PostgreSQL RLS) & Auth

- **Authentication:** Google OAuth via **Neon Managed Better Auth** (`@neondatabase/auth`), issuing short-lived Ed25519 JWTs verified by Express against Neon's public JWKS endpoint.
- **Database-Engine Isolation:** Every tenant route runs inside `withTenantDb(userId, tx => ...)`, executing `SELECT set_config('app.current_user_id', $1, true)` inside the transaction. All 6 tenant tables enforce `FORCE ROW LEVEL SECURITY` using a `NOBYPASSRLS` application role (`apps/api/src/__tests__/storage-rls.test.ts` verifies cross-tenant isolation against live Postgres even without a `WHERE user_id` clause).
- **BYOK Key Vault:** Supports **Encrypted at rest (AES-256-GCM)** or **Session-only (browser memory header, never persisted to DB)** with 1-click deletion, plus an optional server-side `DEMO_GOOGLE_API_KEY`.
