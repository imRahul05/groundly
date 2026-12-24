# Changelog

All notable updates to **Groundly** are documented here, grouped by date.
New commits and pull requests merged to `main` also appear automatically on `/updates`.

## 2026-12-24

### [Security] Safer links and web answers
Groundly now opens only links you paste or that web search returns. A link found inside a document or page is shown to you instead, so hidden text in a file cannot send your data to another site. The link reader also checks the address it actually connects to, closing gaps with IPv6 addresses and changing DNS answers.

### [Fixed] Honest confidence and live citations on web answers
Answers given with web search or a link are now checked against their sources like every other answer. They are rated high only when your own documents clearly support them, and their document citations appear right away instead of after a reload.

## 2026-12-23

### [New] Reference links, live web search, and Context7 docs (#31)
Paste any public URL directly into chat—or attach links from the `+` menu—to read and cite live web pages through an SSRF-guarded fallback chain (Local Reader, Jina Reader, and Exa). Turning on the **Web** toggle runs free Context7 library docs first and falls back across Exa, Tavily, Firecrawl, and Brave with collapsible source cards and hover previews.

### [New] Attach images in chat with the Vision Sub-Agent (#29)
Upload images or documents directly from the composer `+` button. Vision-capable models read images directly, while text-only models automatically delegate to the Vision Sub-Agent (Nemotron 3.5 Super VL with Gemini 3.5 Flash Lite fallback). You can customize **Auto**, **Always Sub-Agent**, or **Direct Only** in **Settings → Vision & images**.

### [Improved] Version-aware chat scoping for large documents (#27, #28)
Pin any single version (`v1`, `v2`, `v3`) from the document drawer or compare two versions in chat from the diff viewer without changing which version is live. Multi-version retrieval balances passages across versions, preserves unchanged clauses, includes a deterministic diff overview on large PDFs, and restores pinned versions when you reopen a chat.

### [Fixed] Document picker selection & library safety (#25, #26)
Clicking **Use all** in the document picker now selects every ready document instead of clearing your scope. Added confirmation dialogs before deleting documents or versions, consolidated uploads into a single drag-and-click zone, and upgraded chat links and clickable citation pills.

## 2026-12-22

### [Performance] Fewer database round-trips per chat turn (#23)
Consolidated per-turn database reads, neighbour expansion, and section completion into fewer transactions and trimmed history loads so answers start faster on remote Neon databases.

### [Improved] Anonymous usage telemetry (#24)
Added anonymous Upstash Redis usage counters for tracking workspace activity without storing private prompts or document contents.

## 2026-12-21

### [New] Mermaid diagrams and non-blocking chat switching (#22)
Answers can now render Mermaid diagrams inline, and you can switch between chats or browse the Library while an answer continues streaming in the background.

### [New] 12 model providers & NVIDIA Nemotron 3.5 default (#18, #19, #20, #21)
Added support for 12 LLM providers—including NVIDIA Nemotron 3.5 Super VL as the default starter model without consuming the shared token cap, plus DeepSeek, Kimi, Qwen, OpenRouter, and self-hosted OpenAI-compatible endpoints.

## 2026-12-20

### [Improved] Mobile layout polish & native OAuth handoff (#15, #16, #17)
Fixed mobile quota banner, settings dialog, and sidebar header spacing; moved the mobile Settings trigger to the sidebar footer; and added `/auth/mobile-callback` for native Android Google OAuth sign-in.

## 2026-12-19

### [New] Dedicated landing page, sign-in, and workspace routes (#14)
Split the public landing page (`/`), sign-in screen (`/login`), and signed-in workspace (`/home`) into clean routes.

## 2026-12-18

### [New] Groundly API (`/v1`), MCP server, and access keys (#11, #12, #13)
Exposed Groundly's shared answer engine over a `/v1` HTTP API and MCP server secured by revocable personal access keys, alongside a unified starter token allowance indicator.

### [Improved] Workspace Overview card & redesigned Settings (#10)
Added the floating Overview card on desktop chats showing scoped documents, cited sources, and token usage, plus a unified multi-section Settings window.

## 2026-12-17

### [New] Unified LangGraph answer engine & redesigned Library (#6, #7, #8)
Moved every chat turn onto a single LangGraph orchestration engine with multi-part question decomposition, a docked source viewer panel, a redesigned Document Library, and live stage progress.

## 2026-12-16

### [New] Built-in document viewer & starter free tier (#5)
Added an in-app document and PDF viewer with page-level citation jumping and introduced free-tier model access.
