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
/**
 * Longest legal path: plan, 3 x (retrieve, grade), 2 x rewrite, 2 x (generate,
 * check) is 13 steps. A bug that loops stops here instead of running on.
 */
export const GRAPH_RECURSION_LIMIT = 30;

export const MAX_SEARCH_QUERIES = 6;
export const MAX_RETRIES = 2;
export const MAX_REGENERATIONS = 1;
/** Passages sent to the grader; the rest of a large merge is dropped by rank. */
export const MAX_GRADED_PASSAGES = 40;
export const MAX_GRADED_PASSAGE_CHARS = 4_500;
export const MAX_CHECKED_PASSAGE_CHARS = 4_500;
/** Same ceiling as the native pipeline's passage budget. */
export const ANSWER_CONTEXT_MAX_TOKENS = 9_000;
export const HELPER_MAX_OUTPUT_TOKENS = 1_200;
