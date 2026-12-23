import { z } from 'zod';
import { EXTERNAL_SOURCE_TYPES } from '@groundly/shared';
import { env } from '../../../config/env.js';
import { runFallbackChain } from '../fallback-chain.js';
import type {
  ExternalAdapter,
  ExternalEvidenceItem,
  FallbackChainResult,
} from '../types.js';
import { extractDomain } from '../url-extract.js';

const MAX_SEARCH_RESULTS = 5;

const exaSearchResponseSchema = z.object({
  results: z
    .array(
      z.object({
        title: z.string().nullable().optional(),
        url: z.string().url(),
        text: z.string().optional(),
        highlights: z.array(z.string()).optional(),
      })
    )
    .default([]),
});

const exaMcpRpcResponseSchema = z.object({
  result: z
    .object({
      content: z
        .array(
          z.object({
            type: z.string(),
            text: z.string().optional(),
          })
        )
        .optional(),
    })
    .optional(),
});

const tavilyResponseSchema = z.object({
  results: z
    .array(
      z.object({
        title: z.string().optional(),
        url: z.string().url(),
        content: z.string().optional(),
      })
    )
    .default([]),
});

const firecrawlSearchResponseSchema = z.object({
  data: z
    .array(
      z.object({
        title: z.string().optional(),
        url: z.string().url(),
        markdown: z.string().optional(),
        description: z.string().optional(),
      })
    )
    .default([]),
});

const braveSearchResponseSchema = z.object({
  web: z
    .object({
      results: z
        .array(
          z.object({
            title: z.string().optional(),
            url: z.string().url(),
            description: z.string().optional(),
          })
        )
        .default([]),
    })
    .optional(),
});

function parseExaMcpTextResults(rawText: string): ExternalEvidenceItem[] {
  const items: ExternalEvidenceItem[] = [];
  const blocks = rawText.split(/\n(?=Title:\s)/g);
  for (const block of blocks) {
    const titleMatch = block.match(/^Title:\s*(.+)$/m);
    const urlMatch = block.match(/^URL:\s*(https?:\/\/\S+)$/m);
    const textMatch = block.match(/(?:Text|Highlights?):\s*([\s\S]+)/i);
    const url = urlMatch?.[1]?.trim();
    if (!url) continue;
    const content = (textMatch?.[1] ?? block).trim().slice(0, 2_400);
    const domain = extractDomain(url);
    items.push({
      sourceType: EXTERNAL_SOURCE_TYPES.WEB,
      title: titleMatch?.[1]?.trim() || domain,
      url,
      domain,
      content,
      snippet: content.replace(/\s+/g, ' ').slice(0, 260),
      provider: 'Exa MCP',
    });
    if (items.length >= MAX_SEARCH_RESULTS) break;
  }
  return items;
}

const exaApiAdapter: ExternalAdapter<string, ExternalEvidenceItem[]> = {
  id: 'search-exa-api',
  label: 'Exa',
  isAvailable: () => env.EXA_API_KEY.length > 0,
  async execute(query, signal) {
    const response = await fetch('https://api.exa.ai/search', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': env.EXA_API_KEY,
      },
      body: JSON.stringify({
        query,
        numResults: MAX_SEARCH_RESULTS,
        contents: { highlights: { maxCharacters: 1_200 } },
      }),
      signal,
    });
    if (!response.ok) {
      throw new Error(`Exa API HTTP ${response.status}`);
    }
    const parsed = exaSearchResponseSchema.parse(await response.json());
    return parsed.results.map((r) => {
      const content =
        r.highlights?.join('\n') || r.text || r.title || r.url;
      const domain = extractDomain(r.url);
      return {
        sourceType: EXTERNAL_SOURCE_TYPES.WEB,
        title: r.title?.trim() || domain,
        url: r.url,
        domain,
        content: content.slice(0, 2_400),
        snippet: content.replace(/\s+/g, ' ').slice(0, 260),
        provider: 'Exa',
      };
    });
  },
};

const exaKeylessMcpAdapter: ExternalAdapter<string, ExternalEvidenceItem[]> = {
  id: 'search-exa-mcp',
  label: 'Exa MCP',
  // Only used when no EXA_API_KEY is configured (zero-key fallback).
  isAvailable: () => env.EXA_API_KEY.length === 0,
  async execute(query, signal) {
    const response = await fetch('https://mcp.exa.ai/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: 'web_search_exa',
          arguments: { query, numResults: MAX_SEARCH_RESULTS },
        },
      }),
      signal,
    });
    if (!response.ok) {
      throw new Error(`Exa MCP HTTP ${response.status}`);
    }
    const raw = await response.text();
    // Streamable HTTP MCP may respond with SSE `data: {...}` lines or plain JSON.
    const jsonLine = raw
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trim())
      .find((line) => line.startsWith('{'));
    const payload: unknown = JSON.parse(jsonLine ?? raw);
    const parsed = exaMcpRpcResponseSchema.parse(payload);
    const text =
      parsed.result?.content
        ?.map((part) => part.text ?? '')
        .join('\n')
        .trim() ?? '';
    return parseExaMcpTextResults(text);
  },
};

const tavilyAdapter: ExternalAdapter<string, ExternalEvidenceItem[]> = {
  id: 'search-tavily',
  label: 'Tavily',
  isAvailable: () => env.TAVILY_API_KEY.length > 0,
  async execute(query, signal) {
    const response = await fetch('https://api.tavily.com/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_key: env.TAVILY_API_KEY,
        query,
        max_results: MAX_SEARCH_RESULTS,
        search_depth: 'basic',
      }),
      signal,
    });
    if (!response.ok) {
      throw new Error(`Tavily HTTP ${response.status}`);
    }
    const parsed = tavilyResponseSchema.parse(await response.json());
    return parsed.results.map((r) => {
      const content = (r.content ?? r.title ?? r.url).trim();
      const domain = extractDomain(r.url);
      return {
        sourceType: EXTERNAL_SOURCE_TYPES.WEB,
        title: r.title?.trim() || domain,
        url: r.url,
        domain,
        content: content.slice(0, 2_400),
        snippet: content.replace(/\s+/g, ' ').slice(0, 260),
        provider: 'Tavily',
      };
    });
  },
};

const firecrawlSearchAdapter: ExternalAdapter<string, ExternalEvidenceItem[]> = {
  id: 'search-firecrawl',
  label: 'Firecrawl',
  isAvailable: () => env.FIRECRAWL_API_KEY.length > 0,
  async execute(query, signal) {
    const response = await fetch('https://api.firecrawl.dev/v1/search', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${env.FIRECRAWL_API_KEY}`,
      },
      body: JSON.stringify({ query, limit: MAX_SEARCH_RESULTS }),
      signal,
    });
    if (!response.ok) {
      throw new Error(`Firecrawl HTTP ${response.status}`);
    }
    const parsed = firecrawlSearchResponseSchema.parse(await response.json());
    return parsed.data.map((r) => {
      const content = (r.markdown ?? r.description ?? r.title ?? r.url).trim();
      const domain = extractDomain(r.url);
      return {
        sourceType: EXTERNAL_SOURCE_TYPES.WEB,
        title: r.title?.trim() || domain,
        url: r.url,
        domain,
        content: content.slice(0, 2_400),
        snippet: content.replace(/\s+/g, ' ').slice(0, 260),
        provider: 'Firecrawl',
      };
    });
  },
};

const braveSearchAdapter: ExternalAdapter<string, ExternalEvidenceItem[]> = {
  id: 'search-brave',
  label: 'Brave Search',
  isAvailable: () => env.BRAVE_API_KEY.length > 0,
  async execute(query, signal) {
    const url = new URL('https://api.search.brave.com/res/v1/web/search');
    url.searchParams.set('q', query);
    url.searchParams.set('count', String(MAX_SEARCH_RESULTS));
    const response = await fetch(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'X-Subscription-Token': env.BRAVE_API_KEY,
      },
      signal,
    });
    if (!response.ok) {
      throw new Error(`Brave Search HTTP ${response.status}`);
    }
    const parsed = braveSearchResponseSchema.parse(await response.json());
    return (parsed.web?.results ?? []).map((r) => {
      const content = (r.description ?? r.title ?? r.url).trim();
      const domain = extractDomain(r.url);
      return {
        sourceType: EXTERNAL_SOURCE_TYPES.WEB,
        title: r.title?.trim() || domain,
        url: r.url,
        domain,
        content: content.slice(0, 2_400),
        snippet: content.replace(/\s+/g, ' ').slice(0, 260),
        provider: 'Brave',
      };
    });
  },
};

export const WEB_SEARCH_ADAPTERS: readonly ExternalAdapter<
  string,
  ExternalEvidenceItem[]
>[] = [
  exaApiAdapter,
  exaKeylessMcpAdapter,
  tavilyAdapter,
  firecrawlSearchAdapter,
  braveSearchAdapter,
];

/** Searches the web through Exa -> Tavily -> Firecrawl -> Brave fallback chain. */
export async function searchWebWithFallback(
  query: string,
  signal: AbortSignal
): Promise<FallbackChainResult<ExternalEvidenceItem[]>> {
  return runFallbackChain(WEB_SEARCH_ADAPTERS, query, signal, {
    perAdapterTimeoutMs: 6_000,
    totalTimeoutMs: 14_000,
    isEmpty: (items) => Array.isArray(items) && items.length === 0,
  });
}
