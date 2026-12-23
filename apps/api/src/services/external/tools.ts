import { z } from 'zod';
import { lookupContext7Docs } from './docs/context7.js';
import type { ExternalEvidenceItem } from './types.js';
import { extractDomain } from './url-extract.js';
import { fetchReferenceUrlWithFallback } from './url-fetch/index.js';
import { searchWebWithFallback } from './web-search/index.js';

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
}

export const readUrlToolInputSchema = z.object({
  url: z.string().url(),
});

export type ReadUrlToolInput = z.infer<typeof readUrlToolInputSchema>;

export interface ReadUrlToolOutput {
  item: ExternalEvidenceItem | null;
  domain: string;
}

/**
 * First-class `web_search` tool with Zod-validated inputs.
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

    if (input.scope === WEB_SEARCH_SCOPES.DOCS) {
      const docsResult = await lookupContext7Docs(input.query, signal);
      if (docsResult.value && docsResult.value.length > 0) {
        return { items: docsResult.value, sourceKind: 'docs' };
      }
    }

    const webResult = await searchWebWithFallback(input.query, signal);
    if (webResult.value && webResult.value.length > 0) {
      return { items: webResult.value, sourceKind: 'web' };
    }

    return { items: [], sourceKind: null };
  },
} as const;

/**
 * First-class `read_url` tool with Zod-validated inputs.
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
    const domain = extractDomain(input.url);
    const result = await fetchReferenceUrlWithFallback(input.url, signal);
    return {
      item: result.value ?? null,
      domain,
    };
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
