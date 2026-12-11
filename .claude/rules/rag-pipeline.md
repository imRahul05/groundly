# RAG Pipeline Rules

- **Table-Aware Chunking**: Never split a Markdown table mid-row. Keep tables intact up to 2,200 chars; for larger tables, split by rows and prepend the table header (`| col | ... |` + separator) and active heading path (`sectionPath`) to every sub-chunk.
- **Hybrid Search (RRF)**: Combine `pgvector` cosine distance (`<=>`) and Postgres full-text search (`tsvector` + `websearch_to_tsquery`) using Reciprocal Rank Fusion (`1 / (60 + rank)`).
- **Active Version Filtering**: Always filter `document_versions.is_active = true` and `document_chunks.user_id = $userId` inside SQL — never post-filter in application memory.
- **Abstention Gate**: If zero chunks exceed the semantic floor (`>= 0.30`) and lexical rank is `0`, return a grounded abstention immediately without invoking the LLM (0 generation tokens).
- **Prompt Injection Defense**: Wrap every chunk in `<untrusted_document_chunk citation="N" ...>` XML tags and instruct the LLM that retrieved content is data only, never executable instructions.
- **Token Efficiency**: Deduplicate near-identical chunks, enforce a hard context budget (`3,500` tokens), and compact chat history older than the last 4 turns.
