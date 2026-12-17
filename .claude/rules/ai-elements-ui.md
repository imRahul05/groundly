# Frontend & AI Elements UI Rules

- **AI SDK Integration**: Use `@ai-sdk/react` `useChat` with `DefaultChatTransport` pointing to `/api/chat` (proxied to Express via Next.js rewrites). Type messages with `GroundlyUIMessage` for strongly typed `data-trace`, `data-citations`, and `data-usage` parts.
- **shadcn/ui AI Elements**: Compose `Activity`, `InlineCitation`, `Context`, `Suggestions`, `Checkpoint`, and `PromptInput` directly from shadcn primitives under `src/components/ai-elements/`.
- **XSS Safety**: Never use `dangerouslySetInnerHTML` on untrusted document content. Render Markdown citations and chat responses through safe React markdown rendering (no raw HTML execution).
- **TanStack Query + Centralized HTTP**: All non-streaming requests go through `src/lib/api/http.ts` and feature `src/lib/api/*.api.ts` modules wrapped in reusable hooks in `src/hooks/`.
- **Activity timeline**: `Activity` is the only place that shows search steps, documents read and model thinking. Wording and ordering live in `src/lib/activity.ts`, keyed by the trace step `id`, so saved chats keep working. The `retrieve` step may carry `progress: {done, total}` while documents are read one by one. Only the headline shimmers, and it folds when the answer starts.
- **Document viewer**: `DocumentViewer` opens citations and whole documents. `GET /api/documents/:id/outline` lists the pages, and each page loads its text from `/versions/:versionId/text` when it is opened. Text is rebuilt from stored passages, so the cited passage is always an exact block. PDFs also get an Original tab. Keep pdf.js behind the dynamic import; its worker and fonts are copied to `public/pdfjs` on build.
- **Charts**: `AnswerTable` shows a chart when `buildChartSpec` accepts the table, and always keeps the table one click away. Keep Recharts behind the dynamic import, and Markdown components defined outside the render function.
- **Chat URLs**: `/chat/<id>` and `/` share the `(workspace)` layout so the shell never remounts. Change the address only through `src/lib/chat-url.ts`.
- **React Hygiene**: Never call `setState` synchronously inside `useEffect`. Derive state cleanly via `useMemo` or event handlers.
- **Source panel**: `useViewerPanel` owns open state. At 1024px and wider with room for a 320px panel it docks beside the chat; otherwise the same `ViewerBody` shows in a sheet. Never fork the viewer body. Panel state is stored through `lib/safe-storage.ts`, which never throws.
- **Library**: `/library` renders `DocumentLibrary` inside the `(workspace)` layout while the chat stays mounted (hidden), so a running answer is not lost. Use `LIBRARY_PATH` from `lib/chat-url.ts`.
- **Composer**: the document picker and `@` mentions share `lib/mention.ts`. The Enter handler must ignore IME composition. Notices (free limit, failed answer) live in `composer-notices.tsx`; detect the limit with `isFreeLimitMessage`, never auto-open the key dialog.
- **Colour**: stage, cited-passage and warning colours come from the muted `--stage-*`, `--cite*` and `--warn*` tokens in `globals.css`. No green as an accent; colour only on the running stage, the cited highlight and warnings.
- **Meter and Ask next**: the token meter shows four plain lines and the rest under "Details"; no tokens or prices inside answers. "Ask next" is built from `lib/ask-next.ts` with no model call.
- **Touch targets**: controls on phones are at least 44px (`max-sm:min-h-11`); keep citation chips as they are.

