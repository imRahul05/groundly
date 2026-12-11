# AI Engineering Setup & Error Log (`AI_LOG.md`)

## How AI Was Structured for Token Efficiency

Rather than maintaining one massive system prompt loaded on every turn, VeriLens uses a **progressive-disclosure AI configuration**:

1. **`CLAUDE.md` (~40 lines):** Hard security and architecture invariants (tenant RLS, atomic version flips, cascading hard deletes, strict TypeScript without `any`/`unknown`, centralized frontend HTTP client).
2. **Scoped Domain Rules (`.claude/rules/`):**
   - `rag-pipeline.md` — Table-aware Markdown chunking, RRF SQL, abstention floor, prompt-injection delimiters.
   - `postgres-rls.md` — Drizzle schema, `withTenantDb` RLS context, atomic version swaps, cascading deletes.
   - `ai-elements-ui.md` — Vercel AI SDK `useChat` typed data parts, shadcn/ui AI Elements composition, XSS-safe Markdown.

---

## Places the AI Was Wrong — And How We Caught & Fixed Them

### 1. Assuming Radix UI `asChild` Props on Latest `shadcn/ui` (`v4.24` / Base UI)
- **What went wrong:** When composing `HoverCardTrigger`, `TooltipTrigger`, and `TooltipProvider` in our AI Elements (`inline-citation.tsx`, `context-meter.tsx`, `prompt-input.tsx`, `providers.tsx`), the AI initially generated Radix-style `asChild`, `openDelay`, and `delayDuration` props.
- **How we caught it:** Running `pnpm --filter @verilens/web typecheck` immediately failed with 7 TypeScript errors revealing that `shadcn@latest` now defaults to **`@base-ui/react@1.9.0`**, which uses `render={<button ... />}` instead of `asChild`, `delay` on triggers/providers instead of `openDelay`/`delayDuration`, and passes `string | null` to `Select.onValueChange`.
- **Fix:** Migrated all 4 components to Base UI's `render` prop API and null-checked `Select` callbacks, achieving zero TypeScript and zero ESLint errors.

### 2. Dropping `@tailwindcss/turbopack` When Customizing `next.config.ts`
- **What went wrong:** While configuring Next.js 16.5 `/api/*` rewrites to our Express backend in `apps/web/next.config.ts`, the AI wrote a clean `NextConfig` with `rewrites()` and `transpilePackages` — accidentally omitting the new Next.js 16.5 + Tailwind 4.3 `turbopack.rules['*.css'].loaders = ['@tailwindcss/turbopack']` block.
- **How we caught it:** Running `pnpm --filter @verilens/web build` produced Turbopack CSS warnings (`Unknown at rule: @apply`, `@theme`, `@custom-variant`) and failed resolving `tw-animate-css`. Inspecting `@tailwindcss/turbopack/README.md` revealed the exact loader rule required by Next 16.5.
- **Fix:** Restored `turbopack.rules` alongside `rewrites()` in `apps/web/next.config.ts`; the production build then compiled cleanly in 698ms.

### 3. LlamaCloud SDK v2.21 Polling Option Name (`maxTimeout` vs `timeout`)
- **What went wrong:** In `apps/api/src/services/parser.ts`, the AI passed `maxTimeout: 180_000` to `client.parsing.parse(...)`.
- **How we caught it:** Running `pnpm --filter @verilens/api build` failed with `TS2561: 'maxTimeout' does not exist in type 'PollingOptions & RequestOptions'. Did you mean 'timeout'?`.
- **Fix:** Updated to `timeout: 180_000` and verified clean TypeScript compilation across the API workspace.
