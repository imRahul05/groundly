/**
 * Switches LangChain's tracing off. Without this, a LANGSMITH_* or LANGCHAIN_*
 * variable left in the environment would send questions and document passages
 * to LangSmith. Imported before any LangChain module is used.
 */
const TRACING_VARIABLES = [
  'LANGSMITH_TRACING',
  'LANGSMITH_TRACING_V2',
  'LANGCHAIN_TRACING',
  'LANGCHAIN_TRACING_V2',
] as const;

for (const name of TRACING_VARIABLES) {
  process.env[name] = 'false';
}
// Never let a stray key make the client try to upload runs.
delete process.env.LANGSMITH_API_KEY;
delete process.env.LANGCHAIN_API_KEY;

/** Each helper step stops waiting after this long and the graph goes on without it. */
export const HELPER_TIMEOUT_MS = 20_000;
/** Same limit the native pipeline gives an answer that has produced nothing. */
export const ANSWER_TIMEOUT_MS = 120_000;
/** The whole graph, whatever the steps do. */
export const GRAPH_TIMEOUT_MS = 300_000;
/** A bug that loops stops here. Each-document turns need one step per document. */
export const GRAPH_RECURSION_LIMIT = 120;

/** Searches the plan may add to the question. A question needing more facts is assessed instead. */
export const MAX_SEARCH_QUERIES = 8;
/**
 * From this many required facts, the evidence is always assessed: one strong hit
 * makes retrieval look confident while another fact is still missing.
 */
export const MIN_FACTS_TO_ASSESS = 3;
/** Extra rounds of searching for facts the evidence does not yet hold. */
export const MAX_SEARCH_ROUNDS = 2;
/** Required facts the assessor may grow the plan's list to. */
export const MAX_REQUIRED_FACTS = 12;
/** An empty or failed answer is written again once; a shown answer never is. */
export const MAX_EMPTY_RETRIES = 1;
export const MAX_ASSESSED_PASSAGES = 40;
export const MAX_ASSESSED_PASSAGE_CHARS = 4_500;
/** Same ceilings as the native pipeline's passage budget. */
export const ANSWER_CONTEXT_MAX_TOKENS = 9_000;
export const ANSWER_CONTEXT_MAX_TOKENS_EVERY_ITEM = 11_000;
export const HELPER_MAX_OUTPUT_TOKENS = 2_000;
export const MAX_CHECKED_PASSAGE_CHARS = 4_500;

/** Each-document questions: limits for one chat turn. */
export const MAX_CHAT_DOCUMENTS = 25;
export const MAX_FIELDS = 6;
/** A document up to this size is read whole by its worker. */
export const WHOLE_DOCUMENT_MAX_TOKENS = 6_000;
export const WORKER_CONCURRENCY = 4;
export const WORKER_PASSAGES_PER_FIELD = 4;
export const WORKER_MAX_OUTPUT_TOKENS = 4_000;
export const WORKER_TIMEOUT_MS = 60_000;
export const WORKER_ATTEMPTS = 2;
export const WORKER_MAX_PASSAGE_CHARS = 6_000;
export const MAX_JOB_DOCUMENTS = 200;
