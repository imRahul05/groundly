# Groundly — Claude Code Instructions (`CLAUDE.md`)

> Canonical cross-agent specification lives in [AGENTS.md](./AGENTS.md). Follow all architecture invariants, TypeScript rules, and verification commands defined there.

## Quick Pointers

- **Core Invariants & Commands:** See [AGENTS.md](./AGENTS.md)
- **Scoped Rules:** Load only the matching domain file under `.claude/rules/`:
  - [`.claude/rules/rag-pipeline.md`](./.claude/rules/rag-pipeline.md)
  - [`.claude/rules/postgres-rls.md`](./.claude/rules/postgres-rls.md)
  - [`.claude/rules/ai-elements-ui.md`](./.claude/rules/ai-elements-ui.md)
- **Architecture Deep Dive:** [docs/architecture.md](./docs/architecture.md)
- **AI Debugging & Error Log:** [AI_LOG.md](./AI_LOG.md)
