# Groundly — Setup & Running Locally

There are three ways to run or evaluate Groundly. Pick whichever fits best:

1. **[Live Deployed App](#option-1-live-deployed-app-zero-setup)** — fastest, zero local install.
2. **[One-Command Local Docker](#option-2-one-command-local-docker-zero-credentials)** — runs Postgres (`pgvector`), Express API, and Next.js locally with **no `.env`, no Neon account, and no login screen**.
3. **[Local `pnpm dev`](#option-3-full-local-development-pnpm-dev)** — full hot-reload dev setup with Neon Auth (Google OAuth) and custom env config.

If anything fails locally, run the built-in diagnostic tool:

```bash
pnpm run doctor
```

---

## Option 1: Live Deployed App (Zero Setup)

Open **[https://verilens-neon.vercel.app](https://verilens-neon.vercel.app)** and click **Continue with Google**.

- New accounts are created automatically on first sign-in.
- Includes a built-in starter allowance (`50,000` free chat tokens on Gemini 4 Hydrogen and Gemini 3.5 Flash-Lite and `2,000` LlamaParse credits / `200` pages).
- You can add your own Google Gemini, Anthropic, OpenAI, NVIDIA, DeepSeek, Kimi, Qwen, GLM, Groq, Together, Fireworks, Mistral, xAI, OpenRouter, LlamaParse, or Deepgram keys anytime in **API Keys** (AES-256-GCM encrypted or tab-only RAM, 1-click delete).

---

## Option 2: One-Command Local Docker (Zero Credentials)

**Prerequisite:** Docker Desktop (or OrbStack / Colima) with Docker Compose v2.

```bash
docker compose up --build
```

Then open **[http://localhost:3000](http://localhost:3000)**.

### What this starts automatically
- **`groundly-postgres`** (`pgvector/pgvector:pg16`) on port `5432`, with schema, `pgvector` HNSW indexes, `tsvector`, and `FORCE ROW LEVEL SECURITY` initialized automatically on boot.
- **`groundly-api`** (Express 5) on port `4000`, storing uploaded raw files in a local Docker volume (`/app/uploads`).
- **`groundly-web`** (Next.js 16) on port `3000`, proxying `/api/*` directly to the API container.

All three ports are open on this machine only (`127.0.0.1`), because the sandbox has no login.

### Direct access & adding your API key
- Docker runs in **`LOCAL_DOCKER_SANDBOX=true`** mode (strictly disabled and refused in `NODE_ENV=production` or on Vercel).
- It skips the Google sign-in screen: the landing page at `/` sends you straight into the workspace at `/home` as `Local Evaluator` (with full Postgres RLS still enforced).
- Click **API Keys** in the top bar (or in the Welcome dialog) and paste any **Google Gemini**, **OpenAI**, or **Anthropic** key to start chatting immediately.
- Optional: add a **LlamaParse** key for high-fidelity table/scanned PDF extraction (otherwise local `unpdf` / `mammoth` parsers run automatically) and a **Deepgram** key for voice dictation (otherwise Browser Web Speech API runs automatically).
- You can also pass optional keys from your shell without editing any file:
  ```bash
  DEMO_GOOGLE_API_KEY="your-key" docker compose up --build
  ```

### Stopping & resetting Docker data
```bash
# Stop containers (keeps database + uploaded files)
docker compose down

# Stop and wipe local database + uploaded files completely
docker compose down -v
```

---

## Option 3: Full Local Development (`pnpm dev`)

**Prerequisites:** Node.js `>= 22`, `pnpm >= 10`, and either a Neon project (Postgres + Neon Auth) or Docker Postgres.

### 1. Install dependencies & configure environment

```bash
pnpm install
cp .env.example .env
cp .env.example apps/web/.env.local
```

Fill in the required values in `.env` (and copy `NEON_AUTH_*` + `API_URL` into `apps/web/.env.local`):

| Variable | Required for `pnpm dev`? | Purpose |
|---|---|---|
| `DATABASE_URL` | **Yes** | Neon Postgres (or local `postgresql://groundly:groundly_dev@localhost:5432/groundly`) |
| `NEON_AUTH_BASE_URL` | **Yes** (unless using Docker sandbox) | Neon Managed Better Auth URL (with Google OAuth enabled) |
| `NEON_AUTH_COOKIE_SECRET` | **Yes** (when Neon Auth is enabled) | Random 32-byte base64 secret (`openssl rand -base64 32`) |
| `KEY_ENCRYPTION_SECRET` | **Yes in prod** (dev default exists) | 64-hex-char AES-256-GCM key (`openssl rand -hex 32`) |
| `AWS_ENDPOINT_URL_S3`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | Optional | Private S3 object storage; falls back to local `uploads/` folder when blank |
| `DEMO_GOOGLE_API_KEY` (or OpenAI / Anthropic / LlamaCloud / Deepgram) | Optional | Shared server fallback keys; users can always bring their own keys in the UI |
| `DEMO_NVIDIA_API_KEY` / `DEMO_OPENROUTER_API_KEY` | Optional | Shared keys for the free Nemotron models only. NVIDIA's trial keys are for testing and development; for a public free tier use OpenRouter's `:free` models. See [model-providers.md](./model-providers.md) |
| `SELF_HOSTED_LLM_BASE_URL` / `SELF_HOSTED_LLM_API_KEY` | Optional | Your own OpenAI-compatible server (Ollama, vLLM, LM Studio, LiteLLM), offered to every user as "Self-hosted" |

### 2. Start Postgres (if using local Docker DB), push schema, and start dev servers

```bash
# Optional: start only Postgres if you aren't using a remote Neon database
docker compose up -d postgres

pnpm db:push
pnpm db:setup-checkpoints  # Only for long jobs (/api/jobs); chat works without it
pnpm dev
```

- Web app: **http://localhost:3000**
- Express API: **http://localhost:4000**

### 3. Verification commands

```bash
pnpm run doctor  # Color-coded environment, Docker, port, and env health check
pnpm lint        # Typecheck shared + api, ESLint web
pnpm test        # API tests, including the Postgres RLS isolation suite
pnpm build       # Production build across shared, api, and web
```

---

## Troubleshooting

Run `pnpm run doctor` first — it checks Node, `pnpm`, Docker CLI/daemon, `docker-compose.yml` validity, ports `3000`/`4000`/`5432`, and `.env` presence with color-coded pass/warn/fail badges and exact fix hints.

- **Port `3000`, `4000`, or `5432` already in use:** Stop any local Postgres or dev server holding that port, or stop existing containers with `docker compose down`.
- **Docker build fails with network or daemon error:** Make sure Docker Desktop / OrbStack is running (`docker info` succeeds), then retry `docker compose up --build`.
- **No LLM key configured in Docker sandbox:** Open **API Keys** in the header and save a Google Gemini, OpenAI, or Anthropic key (stored encrypted in your local Docker Postgres or in tab-only RAM).

## Updating a deployed database

Run both commands against the production database before deploying a version that adds tables. They are safe to run again.

```bash
pnpm db:push               # Tables, indexes and row-level security, including `jobs` and `access_keys`
pnpm db:setup-checkpoints  # LangGraph's own tables, in the `langgraph_checkpoints` schema
```

Both use `MIGRATION_DATABASE_URL` when it is set, because the app's own database role may not be allowed to create tables. If they were not run, chat still works and only long jobs fail.

## Tracking cost

Each answer stores an estimate of its price at the provider's list price. Users see it in the usage meter beside the prompt box. To see what the whole app costs, run this as the database owner:

```sql
SELECT date_trunc('day', created_at)::date AS day,
       usage->>'modelId' AS model,
       count(*) AS answers,
       round(avg((usage->>'costUsd')::numeric), 5) AS avg_usd,
       round(sum((usage->>'costUsd')::numeric), 4) AS total_usd
FROM messages
WHERE usage ? 'costUsd'
GROUP BY 1, 2
ORDER BY 1 DESC, 5 DESC;
```

Not included: reading and indexing uploads, search embeddings, voice, stopped answers, and answers written before this was added. Answers on a user's own key are included. Prices live in `packages/shared/src/pricing.ts`; update them when a provider changes its rates.
