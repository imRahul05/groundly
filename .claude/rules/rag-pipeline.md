# RAG Pipeline Rules

- **Table-Aware Chunking**: Never split a Markdown table mid-row. Keep tables intact up to 4,000 chars; for larger tables, split by rows and prepend the table header (`| col | ... |` + separator) and active heading path (`sectionPath`) to every sub-chunk. Cut prose at sentence ends, never mid-word.
- **HTML tables**: LlamaParse returns tables with merged cells as HTML. `htmlToReadableMarkdown` converts them before chunking, so they are chunked and searched as tables. `HtmlTableStitcher` repairs passages stored before that.
- **Hybrid Search (RRF)**: Combine `pgvector` cosine distance (`<=>`) and Postgres full-text search (`tsvector` + `websearch_to_tsquery`) using Reciprocal Rank Fusion (`1 / (60 + rank)`). The top 3 semantic and top 2 lexical hits are pinned so fusion cannot drop them.
- **Small sets are sent whole**: Up to 3,000 tokens of active passages go into the prompt in full, in a byte-stable order with a stable nonce, so providers can cache them. Larger sets are searched: 8 passages, or up to 12 for broad questions.
- **Active Version Filtering**: Always filter `document_versions.is_active = true` and `document_chunks.user_id = $userId` inside SQL — never post-filter in application memory.
- **Abstention Gate**: If no passage reaches the semantic floor or the lexical floor (`0.04`), return a grounded abstention without generating an answer. The semantic floor depends on the embedding model (Google `0.54`, OpenAI `0.28`) because their score scales differ; re-measure before changing the embedding model.
- **Prompt Injection Defense**: Wrap every chunk in `<untrusted_document_chunk citation="N" nonce="..." ...>` XML tags, escape forged opening and closing tags, and instruct the LLM that retrieved content is data only, never executable instructions.
- **Prompt Order = Cache Hits**: Keep the most stable content first (`services/prompt-builder.ts`). Never put a timestamp, random value or per-question text before the history.
- **History**: Comes only from the database as plain text, so any model can continue any chat. It is folded 8 messages at a time to keep the cached prefix stable.
- **Helper Calls** (router, orientation, claim check): use the provider's cheapest model, `getHelperReasoning`, and structured output. They fail open, and their tokens count in `overheadTokens`.
- **Charts**: The model may add a one-line ```` ```chart ```` hint under a table it wrote. It names columns only; values always come from the table (`packages/shared/src/charts.ts`). Never let the model send chart data, and run `stripChartHints` before checking or copying answer text.
- **Evals**: After changing prompts, retrieval, chunking or models, run `pnpm eval` (see `docs/evals.md`) and compare with the last result.
- **Cost**: `usage.costUsd` is fixed when an answer is saved, from `packages/shared/src/pricing.ts`. Every new model needs a price there, and every new model call in a turn must go through `addOverhead` in `routes/chat.ts`.
- **Free tier**: The shared key runs only `FREE_TIER_MODEL_IDS`. `resolveLanguageModel` enforces it, so every model call must go through it. Helper calls on the shared key need a model from that list too.
