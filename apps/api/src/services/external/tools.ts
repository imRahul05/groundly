import { z } from 'zod';
import { EXTERNAL_SOURCE_TYPES } from '@groundly/shared';
import { getL2CacheEntry, setL2CacheEntry } from '../l2-cache.js';
import { createTtlCache } from '../ttl-cache.js';
import { lookupContext7Docs } from './docs/context7.js';
import type { ExternalEvidenceItem } from './types.js';
import { extractDomain } from './url-extract.js';
import { fetchReferenceUrlWithFallback } from './url-fetch/index.js';
import { searchWebWithFallback } from './web-search/index.js';

const externalEvidenceItemSchema = z.object({
  sourceType: z.enum([
    EXTERNAL_SOURCE_TYPES.WEB,
    EXTERNAL_SOURCE_TYPES.URL,
    EXTERNAL_SOURCE_TYPES.DOCS,
  ]),
  title: z.string(),
  url: z.string(),
  domain: z.string(),
  content: z.string(),
  snippet: z.string(),
  provider: z.string(),
});

const webSearchOutputSchema = z.object({
  items: z.array(externalEvidenceItemSchema),
  sourceKind: z.enum(['docs', 'web']).nullable(),
});

const readUrlOutputSchema = z.object({
  item: externalEvidenceItemSchema.nullable(),
  domain: z.string(),
});

const WEB_SEARCH_CACHE_TTL_MS = 4 * 60 * 1000;
const URL_READ_CACHE_TTL_MS = 10 * 60 * 1000;
const EXTERNAL_CACHE_MAX_ENTRIES = 200;
const EXTERNAL_RATE_LIMIT_WINDOW_MS = 60 * 1000;
const EXTERNAL_RATE_LIMIT_MAX_CALLS = 20;

const webSearchCache = createTtlCache<WebSearchToolOutput>({
  maxEntries: EXTERNAL_CACHE_MAX_ENTRIES,
  ttlMs: WEB_SEARCH_CACHE_TTL_MS,
});

const urlReadCache = createTtlCache<ReadUrlToolOutput>({
  maxEntries: EXTERNAL_CACHE_MAX_ENTRIES,
  ttlMs: URL_READ_CACHE_TTL_MS,
});

const externalCallTimestamps = new Map<string, number[]>();

export interface RateLimitCheckResult {
  allowed: boolean;
  retryAfterMs: number;
}

/**
 * Per-user sliding-window rate limiter for uncached external web/URL fetches
 * (20 calls / 60s). Cached hits do not consume quota.
 */
export function checkExternalToolRateLimit(
  userId: string,
  now = Date.now(),
  maxCalls = EXTERNAL_RATE_LIMIT_MAX_CALLS
): RateLimitCheckResult {
  const cutoff = now - EXTERNAL_RATE_LIMIT_WINDOW_MS;
  const recent = (externalCallTimestamps.get(userId) ?? []).filter(
    (ts) => ts > cutoff
  );
  if (recent.length >= maxCalls) {
    externalCallTimestamps.set(userId, recent);
    const oldest = recent[0] ?? now;
    return {
      allowed: false,
      retryAfterMs: Math.max(1_000, oldest + EXTERNAL_RATE_LIMIT_WINDOW_MS - now),
    };
  }
  recent.push(now);
  externalCallTimestamps.set(userId, recent);
  // Cap map size to prevent unbounded memory growth under churn.
  if (externalCallTimestamps.size > 5_000) {
    const oldestUser = externalCallTimestamps.keys().next().value;
    if (oldestUser !== undefined) {
      externalCallTimestamps.delete(oldestUser);
    }
  }
  return { allowed: true, retryAfterMs: 0 };
}

/** Clears per-user external tool rate-limit windows (useful in tests). */
export function clearExternalToolRateLimits(): void {
  externalCallTimestamps.clear();
}

/** Returns true when a normalized URL is already warm in the read_url cache. */
export function isUrlCached(rawUrl: string): boolean {
  return urlReadCache.get(normalizeUrlCacheKey(rawUrl)) !== undefined;
}

/** Returns true when a normalized web_search query is already warm in cache. */
export function isWebSearchCached(query: string, scope: WebSearchScope): boolean {
  return webSearchCache.get(buildWebSearchCacheKey(query, scope)) !== undefined;
}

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

    const l2Key = `web:${cacheKey}`;
    const l2Hit = await getL2CacheEntry(l2Key, webSearchOutputSchema);
    if (l2Hit && l2Hit.items.length > 0) {
      webSearchCache.set(cacheKey, l2Hit);
      return { ...l2Hit, fromCache: true };
    }

    if (input.scope === WEB_SEARCH_SCOPES.DOCS) {
      const docsResult = await lookupContext7Docs(input.query, signal);
      if (docsResult.value && docsResult.value.length > 0) {
        const output: WebSearchToolOutput = {
          items: docsResult.value,
          sourceKind: 'docs',
        };
        webSearchCache.set(cacheKey, output);
        setL2CacheEntry(l2Key, output, WEB_SEARCH_CACHE_TTL_MS);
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
      setL2CacheEntry(l2Key, output, WEB_SEARCH_CACHE_TTL_MS);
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

    const l2Key = `url:${cacheKey}`;
    const l2Hit = await getL2CacheEntry(l2Key, readUrlOutputSchema);
    if (l2Hit?.item) {
      urlReadCache.set(cacheKey, l2Hit);
      return { ...l2Hit, fromCache: true };
    }

    const domain = extractDomain(input.url);
    const result = await fetchReferenceUrlWithFallback(input.url, signal);
    const output: ReadUrlToolOutput = {
      item: result.value ?? null,
      domain,
    };
    if (output.item) {
      urlReadCache.set(cacheKey, output);
      setL2CacheEntry(l2Key, output, URL_READ_CACHE_TTL_MS);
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
