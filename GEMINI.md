# Groundly — Gemini / Antigravity Instructions (`GEMINI.md`)

> This file follows the universal instructions in [AGENTS.md](./AGENTS.md) and mirrors [CLAUDE.md](./CLAUDE.md) so all AI coding agents share one source of truth.

## Always Follow

1. Read and strictly enforce every architecture invariant, TypeScript rule, and SDK convention in [AGENTS.md](./AGENTS.md) (and [CLAUDE.md](./CLAUDE.md)).
2. Load only the relevant scoped rule file before editing that layer:
   - [`.claude/rules/rag-pipeline.md`](./.claude/rules/rag-pipeline.md)
   - [`.claude/rules/postgres-rls.md`](./.claude/rules/postgres-rls.md)
   - [`.claude/rules/ai-elements-ui.md`](./.claude/rules/ai-elements-ui.md)
3. Review known gotchas in [AI_LOG.md](./AI_LOG.md) before modifying LlamaParse ingestion, Base UI triggers, or `ScrollArea` layouts.
4. Run `pnpm lint`, `pnpm test`, and `pnpm build` before concluding changes.
