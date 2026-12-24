import { z } from 'zod';
import { createTtlCache } from '../ttl-cache.js';
import { lookupContext7Docs } from './docs/context7.js';
import type { ExternalEvidenceItem } from './types.js';
import { extractDomain } from './url-extract.js';
import { fetchReferenceUrlWithFallback } from './url-fetch/index.js';
import { searchWebWithFallback } from './web-search/index.js';

const WEB_SEARCH_CACHE_TTL_MS = 4 * 60 * 1000;
const URL_READ_CACHE_TTL_MS = 10 * 60 * 1000;
const EXTERNAL_CACHE_MAX_ENTRIES = 200;

const webSearchCache = createTtlCache<WebSearchToolOutput>({
  maxEntries: EXTERNAL_CACHE_MAX_ENTRIES,
  ttlMs: WEB_SEARCH_CACHE_TTL_MS,
});

const urlReadCache = createTtlCache<ReadUrlToolOutput>({
  maxEntries: EXTERNAL_CACHE_MAX_ENTRIES,
  ttlMs: URL_READ_CACHE_TTL_MS,
});

function buildWebSearchCacheKey(query: string, scope: WebSearchScope): string {
  const normalized = query
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s./:-]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return `${scope}:${normalized}`;
}

function normalizeUrlCacheKey(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    parsed.hash = '';
    return parsed.toString();
  } catch {
    return rawUrl.trim();
  }
}

/** Clears cached external web search and URL fetch entries (useful in tests). */
export function clearExternalToolCaches(): void {
  webSearchCache.clear();
  urlReadCache.clear();
}

export const WEB_SEARCH_SCOPES = {
  WEB: 'web',
  DOCS: 'docs',
} as const;

export type WebSearchScope =
  (typeof WEB_SEARCH_SCOPES)[keyof typeof WEB_SEARCH_SCOPES];

export const webSearchToolInputSchema = z.object({
  query: z.string().trim().min(1).max(300),
  scope: z
    .enum([WEB_SEARCH_SCOPES.WEB, WEB_SEARCH_SCOPES.DOCS])
    .default(WEB_SEARCH_SCOPES.WEB),
});

export type WebSearchToolInput = z.infer<typeof webSearchToolInputSchema>;

export interface WebSearchToolOutput {
  items: ExternalEvidenceItem[];
  sourceKind: 'docs' | 'web' | null;
  fromCache?: boolean;
}

export const readUrlToolInputSchema = z.object({
  url: z.string().url(),
});

export type ReadUrlToolInput = z.infer<typeof readUrlToolInputSchema>;

export interface ReadUrlToolOutput {
  item: ExternalEvidenceItem | null;
  domain: string;
  fromCache?: boolean;
}

/**
 * First-class `web_search` tool with Zod-validated inputs and short-TTL caching.
 * Routes documentation queries to live library docs first and falls back to
 * live web search seamlessly without exposing backend search vendors.
 */
export const webSearchTool = {
  name: 'web_search',
  description:
    'Search the live web or software documentation for up-to-date facts, news, or API references.',
  inputSchema: webSearchToolInputSchema,
  async execute(
    rawInput: WebSearchToolInput,
    signal: AbortSignal
  ): Promise<WebSearchToolOutput> {
    const input = webSearchToolInputSchema.parse(rawInput);
    const cacheKey = buildWebSearchCacheKey(input.query, input.scope);
    const cached = webSearchCache.get(cacheKey);
    if (cached) {
      return { ...cached, fromCache: true };
    }

    if (input.scope === WEB_SEARCH_SCOPES.DOCS) {
      const docsResult = await lookupContext7Docs(input.query, signal);
      if (docsResult.value && docsResult.value.length > 0) {
        const output: WebSearchToolOutput = {
          items: docsResult.value,
          sourceKind: 'docs',
        };
        webSearchCache.set(cacheKey, output);
        return output;
      }
    }

    const webResult = await searchWebWithFallback(input.query, signal);
    if (webResult.value && webResult.value.length > 0) {
      const output: WebSearchToolOutput = {
        items: webResult.value,
        sourceKind: 'web',
      };
      webSearchCache.set(cacheKey, output);
      return output;
    }

    return { items: [], sourceKind: null };
  },
} as const;

/**
 * First-class `read_url` tool with Zod-validated inputs and short-TTL caching.
 * Reads and extracts clean text from a public URL without exposing fetch vendors.
 */
export const readUrlTool = {
  name: 'read_url',
  description:
    'Fetch and extract readable text from a public web page or documentation link.',
  inputSchema: readUrlToolInputSchema,
  async execute(
    rawInput: ReadUrlToolInput,
    signal: AbortSignal
  ): Promise<ReadUrlToolOutput> {
    const input = readUrlToolInputSchema.parse(rawInput);
    const cacheKey = normalizeUrlCacheKey(input.url);
    const cached = urlReadCache.get(cacheKey);
    if (cached) {
      return { ...cached, fromCache: true };
    }

    const domain = extractDomain(input.url);
    const result = await fetchReferenceUrlWithFallback(input.url, signal);
    const output: ReadUrlToolOutput = {
      item: result.value ?? null,
      domain,
    };
    if (output.item) {
      urlReadCache.set(cacheKey, output);
    }
    return output;
  },
} as const;

export const EXTERNAL_TOOL_DEFINITIONS = [
  {
    name: webSearchTool.name,
    description: webSearchTool.description,
    inputSchema: webSearchTool.inputSchema,
  },
  {
    name: readUrlTool.name,
    description: readUrlTool.description,
    inputSchema: readUrlTool.inputSchema,
  },
] as const;
