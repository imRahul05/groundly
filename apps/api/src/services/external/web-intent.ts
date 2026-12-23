import { generateText } from 'ai';
import { z } from 'zod';
import {
  detectObviousGarbagePrompt,
  detectSimpleGreeting,
} from '../prompt-router.js';
import type { ResolvedLanguageModel } from '../providers.js';
import { WEB_SEARCH_SCOPES, type WebSearchScope } from './tools.js';

const INTENT_TIMEOUT_MS = 4_000;

const webIntentResponseSchema = z.object({
  shouldCallWebSearch: z.boolean(),
  searchQuery: z.string().trim().min(1).max(240).nullable().optional(),
  scope: z
    .enum([WEB_SEARCH_SCOPES.WEB, WEB_SEARCH_SCOPES.DOCS])
    .optional()
    .default(WEB_SEARCH_SCOPES.WEB),
});

export interface WebSearchIntentDecision {
  shouldCallWebSearch: boolean;
  searchQuery: string | null;
  scope: WebSearchScope;
}

export interface RecentTurnSummary {
  role: 'user' | 'assistant';
  text: string;
}

const CONVERSATIONAL_NO_SEARCH_PATTERNS: readonly RegExp[] = [
  /^(?:hi|hello|hey|yo|sup|hola|namaste|greetings?)(?:[\s,!?.]+(?:there|everyone|groundly|assistant|friend|bot))?[\s!?.]*$/i,
  /^(?:good\s+(?:morning|afternoon|evening|night)|gm|gn)[\s!?.]*$/i,
  /^(?:(?:thanks?|thank\s+you|thx|ty|appreciate\s+it|got\s+it|understood|sounds\s+good|makes\s+sense|ok(?:ay)?|sure|cool|nice|great|awesome|perfect|alright|bye|goodbye|see\s+you)[\s,!?.]*){1,3}$/i,
  /^(?:how\s+are\s+you|who\s+are\s+you|what\s+can\s+you\s+do|help\s+me)[\s!?.]*$/i,
  /^(?:make\s+(?:it|that)\s+(?:shorter|longer|simpler|clearer|concise)|summarize\s+(?:that|this|above)|explain\s+(?:that|this)\s+(?:again|simply)|rewrite\s+(?:that|this)|put\s+(?:that|this)\s+in\s+(?:a\s+table|bullets?))[\s!?.]*$/i,
];

/**
 * Deterministic 0ms guard for greetings, acknowledgements, and pure formatting
 * requests that never need a live internet search.
 */
export function isConversationalNoSearchPrompt(query: string): boolean {
  const trimmed = query.trim();
  if (trimmed.length === 0) return true;
  if (detectSimpleGreeting(trimmed) !== null) return true;
  if (detectObviousGarbagePrompt(trimmed) !== null) return true;
  return CONVERSATIONAL_NO_SEARCH_PATTERNS.some((pattern) =>
    pattern.test(trimmed)
  );
}

const EXPLICIT_EXTERNAL_SIGNAL_PATTERN =
  /\b(?:search\s+(?:the\s+)?web|on\s+the\s+web|online|internet|latest|recent|today|current(?:ly)?|news|202[5-9]|market\s+rate|irdai|rbi|sebi|fda|sec\s+filing|official\s+(?:site|website|docs|documentation)|npm|github|api\s+docs?|sdk|framework|weather|stock\s+price)\b/i;

const DOCUMENT_FIRST_INTENT_PATTERN =
  /\b(?:this|my|the|our|uploaded)\s+(?:policy|document|doc|pdf|file|contract|report|resume|cv|agreement|manual|spreadsheet|csv)\b|\b(?:from|in)\s+(?:the|my|this)\s+(?:policy|document|doc|pdf|file|uploaded)\b|\b(?:chart|graph|plot|table|diagram|mermaid|flowchart|breakdown|compare\s+(?:the\s+)?(?:clauses?|sections?|versions?|documents?|policies))\b/i;

/**
 * True when the workspace has uploaded documents and the prompt is clearly
 * asking about those documents (or asking for a chart/table/diagram from them)
 * without explicitly requesting live external/web information.
 */
export function isClearlyDocumentOnlyPrompt(
  query: string,
  activeDocTitles: readonly string[]
): boolean {
  if (activeDocTitles.length === 0) return false;
  const trimmed = query.trim();
  if (EXPLICIT_EXTERNAL_SIGNAL_PATTERN.test(trimmed)) {
    return false;
  }
  if (DOCUMENT_FIRST_INTENT_PATTERN.test(trimmed)) {
    return true;
  }
  const lower = trimmed.toLowerCase();
  for (const title of activeDocTitles) {
    const tokens = title
      .replace(/\.[a-z0-9]+$/i, '')
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((t) => t.length >= 5);
    if (tokens.some((token) => lower.includes(token))) {
      return true;
    }
  }
  return false;
}
function extractFirstJsonObject(raw: string): string | null {
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) {
    return null;
  }
  return raw.slice(start, end + 1);
}

/**
 * Model-agnostic planner that decides whether to invoke the `web_search` tool
 * and rewrites follow-ups into a clean, self-contained search query.
 * Works with every answer model (including providers without native tool calling).
 */
export async function decideWebSearchToolCall(params: {
  query: string;
  recentHistory: readonly RecentTurnSummary[];
  activeDocumentCount: number;
  activeDocTitles?: readonly string[];
  hasExplicitDocScope: boolean;
  helperModel: ResolvedLanguageModel | null;
  signal: AbortSignal;
}): Promise<WebSearchIntentDecision> {
  const {
    query,
    recentHistory,
    activeDocumentCount,
    activeDocTitles = [],
    hasExplicitDocScope,
    helperModel,
    signal,
  } = params;

  const trimmed = query.trim();
  if (isConversationalNoSearchPrompt(trimmed)) {
    return {
      shouldCallWebSearch: false,
      searchQuery: null,
      scope: WEB_SEARCH_SCOPES.WEB,
    };
  }

  if (isClearlyDocumentOnlyPrompt(trimmed, activeDocTitles)) {
    return {
      shouldCallWebSearch: false,
      searchQuery: null,
      scope: WEB_SEARCH_SCOPES.WEB,
    };
  }

  if (!helperModel) {
    // If documents exist and no helper model is available, prefer document RAG
    // unless the user explicitly signaled external/live web intent.
    const shouldSearch =
      activeDocumentCount === 0 || EXPLICIT_EXTERNAL_SIGNAL_PATTERN.test(trimmed);
    return {
      shouldCallWebSearch: shouldSearch,
      searchQuery: shouldSearch ? trimmed : null,
      scope: WEB_SEARCH_SCOPES.WEB,
    };
  }

  const historyContext = recentHistory
    .slice(-4)
    .map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.text.slice(0, 220)}`)
    .join('\n');

  const docTitlesLine =
    activeDocTitles.length > 0
      ? `Uploaded documents in workspace (${activeDocumentCount}): ${activeDocTitles.slice(0, 10).join(', ')}`
      : `Uploaded documents in workspace: ${activeDocumentCount}`;

  const systemPrompt = [
    'You are a tool router for Groundly, a document-first Q&A assistant with a `web_search` tool.',
    'Decide whether the user message genuinely requires calling `web_search`.',
    'IMPORTANT — Document-First Rule: If the user has uploaded documents and is asking about those documents (clauses, coverages, numbers, summaries, charts, tables, diagrams, or verifying content inside them), set `shouldCallWebSearch: false`.',
    'Also set `shouldCallWebSearch: false` for greetings, small talk, acknowledgements, or requests that only reformat/explain a previous reply.',
    'Set `shouldCallWebSearch: true` ONLY when the user asks for external facts, current events, latest regulations, library/API documentation, or general world knowledge outside their uploaded files (or when they have 0 uploaded documents).',
    'When true, write a clean, concise, self-contained `searchQuery` (resolve any follow-up pronouns from recent history).',
    'Set `scope: "docs"` ONLY for programming library, SDK, or framework documentation questions; otherwise use `scope: "web"`.',
    'Respond with ONLY a raw JSON object matching: {"shouldCallWebSearch": boolean, "searchQuery": string | null, "scope": "web" | "docs"}',
  ].join('\n');

  const userPrompt = [
    `${docTitlesLine} (explicitly scoped to docs: ${hasExplicitDocScope ? 'yes' : 'no'})`,
    historyContext ? `Recent conversation:\n${historyContext}` : null,
    `Current user message: ${trimmed}`,
  ]
    .filter((part): part is string => part !== null)
    .join('\n\n');

  try {
    const timeoutSignal = AbortSignal.timeout(INTENT_TIMEOUT_MS);
    const combinedSignal = AbortSignal.any([signal, timeoutSignal]);

    const result = await generateText({
      model: helperModel.model,
      system: systemPrompt,
      prompt: userPrompt,
      maxOutputTokens: 160,
      temperature: 0,
      abortSignal: combinedSignal,
    });

    const jsonText = extractFirstJsonObject(result.text.trim());
    if (!jsonText) {
      return {
        shouldCallWebSearch: true,
        searchQuery: trimmed,
        scope: WEB_SEARCH_SCOPES.WEB,
      };
    }

    const parsed = webIntentResponseSchema.safeParse(JSON.parse(jsonText));
    if (!parsed.success) {
      return {
        shouldCallWebSearch: true,
        searchQuery: trimmed,
        scope: WEB_SEARCH_SCOPES.WEB,
      };
    }

    return {
      shouldCallWebSearch: parsed.data.shouldCallWebSearch,
      searchQuery: parsed.data.shouldCallWebSearch
        ? (parsed.data.searchQuery ?? trimmed)
        : null,
      scope: parsed.data.scope,
    };
  } catch {
    // Never fail a user's turn because the fast router timed out or errored.
    return {
      shouldCallWebSearch: true,
      searchQuery: trimmed,
      scope: WEB_SEARCH_SCOPES.WEB,
    };
  }
}
