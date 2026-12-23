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
  hasExplicitDocScope: boolean;
  helperModel: ResolvedLanguageModel | null;
  signal: AbortSignal;
}): Promise<WebSearchIntentDecision> {
  const {
    query,
    recentHistory,
    activeDocumentCount,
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

  if (!helperModel) {
    return {
      shouldCallWebSearch: true,
      searchQuery: trimmed,
      scope: WEB_SEARCH_SCOPES.WEB,
    };
  }

  const historyContext = recentHistory
    .slice(-4)
    .map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.text.slice(0, 220)}`)
    .join('\n');

  const systemPrompt = [
    'You are a tool router for a document Q&A assistant with a `web_search` tool.',
    'Decide whether the user message requires calling `web_search`.',
    'Set `shouldCallWebSearch: false` for greetings, small talk, acknowledgements, or requests that only reformat/explain the previous reply or strictly refer to uploaded documents without needing external info.',
    'Set `shouldCallWebSearch: true` when the user asks for external facts, current events, regulations, library/API documentation, or general knowledge outside their uploaded files.',
    'When true, write a clean, concise, self-contained `searchQuery` (resolve any follow-up pronouns from recent history).',
    'Set `scope: "docs"` ONLY for programming library, SDK, or framework documentation questions; otherwise use `scope: "web"`.',
    'Respond with ONLY a raw JSON object matching: {"shouldCallWebSearch": boolean, "searchQuery": string | null, "scope": "web" | "docs"}',
  ].join('\n');

  const userPrompt = [
    `Uploaded documents in workspace: ${activeDocumentCount} (explicitly scoped to docs: ${hasExplicitDocScope ? 'yes' : 'no'})`,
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
