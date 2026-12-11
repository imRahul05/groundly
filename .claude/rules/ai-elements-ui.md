# Frontend & AI Elements UI Rules

- **AI SDK Integration**: Use `@ai-sdk/react` `useChat` with `DefaultChatTransport` pointing to `/api/chat` (proxied to Express via Next.js rewrites). Type messages with `GroundlyUIMessage` for strongly typed `data-trace`, `data-citations`, and `data-usage` parts.
- **shadcn/ui AI Elements**: Compose `Trace`, `Reasoning`, `InlineCitation`, `Context`, `Suggestions`, `Checkpoint`, and `PromptInput` directly from shadcn primitives under `src/components/ai-elements/`.
- **XSS Safety**: Never use `dangerouslySetInnerHTML` on untrusted document content. Render Markdown citations and chat responses through safe React markdown rendering (no raw HTML execution).
- **TanStack Query + Centralized HTTP**: All non-streaming requests go through `src/lib/api/http.ts` and feature `src/lib/api/*.api.ts` modules wrapped in reusable hooks in `src/hooks/`.
- **React Hygiene**: Never call `setState` synchronously inside `useEffect`. Derive state cleanly via `useMemo` or event handlers.
