# Groundly — AI Setup & Real Debugging Log (`AI_LOG.md`)

## How AI Was Structured

Instead of stuffing one giant monolithic prompt into every turn, Groundly uses a **progressive-disclosure multi-agent setup**:

1. **[`AGENTS.md`](./AGENTS.md)** (mirrored by [`CLAUDE.md`](./CLAUDE.md) and [`GEMINI.md`](./GEMINI.md)): Compact, always-loaded invariants — PostgreSQL RLS, atomic versioning, hard deletes, strict TypeScript (`no any/unknown`), TanStack Query server state, and critical SDK gotchas.
2. **Scoped Domain Rules (`.claude/rules/`):** Loaded only when working inside that specific layer (`rag-pipeline.md`, `postgres-rls.md`, `ai-elements-ui.md`).
3. **Verification Gate:** Every milestone had to pass `pnpm lint`, `pnpm test` (including a live Neon PostgreSQL RLS integration test), and `pnpm build` before pushing or deploying.

---

## Places the AI Was Wrong — And How I Caught & Fixed Them

### 1. LlamaCloud SDK v2 Polling Units (`seconds` vs. `milliseconds`) — *Biggest Production Catch*
- **What the AI got wrong:** When integrating `@llamaindex/llama-cloud` in `apps/api/src/services/parser.ts`, the AI passed `pollingInterval: 1500` and `timeout: 45_000`, assuming standard JavaScript milliseconds. When uploading a large insurance policy PDF hit Vercel's 60-second serverless timeout, the AI initially blamed LlamaParse for being slow on large PDFs and suggested raising timeouts.
- **How I caught it:** I uploaded the exact same PDF directly on LlamaParse's web dashboard and observed it finish in **~10–15 seconds**. I challenged the AI with LlamaCloud's official JavaScript snippet, forcing inspection of the SDK's `PollingOptions` TypeScript definition — which revealed the SDK expects **seconds**, not milliseconds (`pollingInterval: 1500` was sleeping for **25 minutes** between polls, and `timeout: 45_000` was **12.5 hours**!).
- **Fix:** Fixed `PollingOptions` to `pollingInterval: 1, maxInterval: 3, timeout: 120` seconds, added a unit-test guard in `apps/api/src/__tests__/parser-chunker-edge.test.ts` so millisecond values can never regress, and then upgraded production ingestion to **LlamaParse v2 push webhooks** so Vercel serverless functions don't sit idle polling at all.

### 2. LlamaCloud Cache-Hit Silent Webhook Omission
- **What the AI got wrong:** After implementing push webhooks (`POST /api/webhooks/llamaparse`) for Vercel production, the AI assumed every `client.parsing.create(...)` call would eventually fire a `parse.success` webhook callback.
- **How I caught it:** I re-uploaded the same policy PDF in production and saw it stay stuck in `parsing` for over a minute while Chrome DevTools logged repeated `GET /api/documents` (`304`) checks. Inspecting Vercel runtime logs alongside the LlamaCloud job status revealed that LlamaCloud deduplicates identical files by content hash and immediately returns `job.status === "COMPLETED"` from cache — **without ever firing a webhook** because the job never transitioned from `RUNNING → COMPLETED`.
- **Fix:** Updated `submitLlamaParseWebhookJob` to inspect `job.status` immediately and complete cached `COMPLETED` jobs right away, added a 15-second self-healing reconciler (`reconcilePendingLlamaWebhookJobs`) for dropped/missed webhooks, and replaced flat `2s` frontend polling with stepped backoff (`3s → 5s → 8s`, off when idle).

### 3. Bypassing TanStack Query on Chat History Clicks (Duplicate Requests)
- **What the AI got wrong:** Although TanStack Query was installed and configured in `use-conversations.ts`, `handleSelectConversation` in `workspace-shell.tsx` called raw `fetchConversationMessages(convId)` directly.
- **How I caught it:** Watching the Chrome DevTools Network tab while clicking a saved chat multiple times before it loaded showed **5 parallel `GET /api/conversations/:id/messages` requests** — plus another full network call even when clicking an already-loaded conversation, with no loading indicator on screen.
- **Fix:** Routed conversation loading through `queryClient.fetchQuery` (`5 min` `staleTime`) with in-flight guards (`loadingConversationId`), latest-click race protection, instant return on the already-active chat, and a shimmer loading skeleton + sidebar spinner.

### 4. Radix UI `asChild` vs. `shadcn/ui` `@base-ui/react` & Flex Scroll Clipping
- **What the AI got wrong:**
  1. Generated Radix-style `asChild` / `openDelay` / `delayDuration` props on `HoverCardTrigger` and `TooltipTrigger`, even though `shadcn@latest` installed `@base-ui/react@1.9.0` (`render={...}` and `delay`).
  2. Rendered `<ScrollArea className="flex-1">` without `min-h-0 overflow-hidden`, causing tall conversations to push the bottom model selector and chat composer below the viewport.
- **How I caught it:** TypeScript caught the Base UI prop mismatches immediately; visual testing on real long conversations caught the bottom composer clipping and mobile overflow on suggested questions.
- **Fix:** Standardized all UI primitives on Base UI's `render` prop, enforced `min-h-0 overflow-hidden` on `ScrollArea` and flex column wrappers, compacted the mobile header (moving the context meter into the composer and using a single cycling theme toggle), and added wrapped mobile layout rules for starter suggestions.

### 5. Next.js 16.5 + `@tailwindcss/turbopack` CSS Loader Rule
- **What the AI got wrong:** When adding `/api/*` rewrites to `apps/web/next.config.ts`, the AI accidentally dropped Next.js 16.5's `turbopack.rules['*.css'].loaders = ['@tailwindcss/turbopack']` configuration.
- **How I caught it:** Running `pnpm --filter @verilens/web build` produced Turbopack CSS errors (`Unknown at rule: @apply`, `@theme`).
- **Fix:** Restored the `turbopack.rules` block alongside `rewrites()` in `apps/web/next.config.ts`.
