import { z } from 'zod';
import { EXTERNAL_SOURCE_TYPES } from '@groundly/shared';
import { env } from '../../../config/env.js';
import { runFallbackChain } from '../fallback-chain.js';
import type {
  ExternalAdapter,
  ExternalEvidenceItem,
  FallbackChainResult,
} from '../types.js';

/** Common developer libraries where Context7 provides fresher docs than general search. */
const KNOWN_LIBRARIES: ReadonlyArray<{ pattern: RegExp; libraryName: string }> = [
  { pattern: /\bshadcn(?:\/ui)?\b/i, libraryName: 'shadcn-ui' },
  { pattern: /\bbase\s*ui\b/i, libraryName: 'base-ui' },
  { pattern: /\bnext\.?js\b/i, libraryName: 'next.js' },
  { pattern: /\breact\b/i, libraryName: 'react' },
  { pattern: /\bdrizzle(?:\s+orm)?\b/i, libraryName: 'drizzle-orm' },
  { pattern: /\bprisma\b/i, libraryName: 'prisma' },
  { pattern: /\btailwind(?:\s*css)?\b/i, libraryName: 'tailwindcss' },
  { pattern: /\bzod\b/i, libraryName: 'zod' },
  { pattern: /\blanggraph\b/i, libraryName: 'langgraph' },
  { pattern: /\b(?:vercel\s+)?ai\s+sdk\b/i, libraryName: 'ai-sdk' },
  { pattern: /\bbetter[- ]?auth\b/i, libraryName: 'better-auth' },
  { pattern: /\btanstack\s+query\b/i, libraryName: 'tanstack-query' },
  { pattern: /\bexpress\b/i, libraryName: 'express' },
  { pattern: /\bvitest\b/i, libraryName: 'vitest' },
  { pattern: /\btypescript\b/i, libraryName: 'typescript' },
];

const context7SearchSchema = z.object({
  results: z
    .array(
      z.object({
        id: z.string(),
        title: z.string().optional(),
      })
    )
    .default([]),
});

const context7ContextItemSchema = z.object({
  title: z.string().optional(),
  content: z.string().optional(),
  source: z.string().optional(),
});

/** Detects if a query is asking about a software library/framework supported by Context7. */
export function detectContext7Library(query: string): string | null {
  for (const entry of KNOWN_LIBRARIES) {
    if (entry.pattern.test(query)) {
      return entry.libraryName;
    }
  }
  return null;
}

const context7Adapter: ExternalAdapter<
  { libraryName: string; query: string },
  ExternalEvidenceItem[]
> = {
  id: 'docs-context7',
  label: 'Context7 Docs',
  isAvailable: () => true,
  async execute({ libraryName, query }, signal) {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (env.CONTEXT7_API_KEY) {
      headers.Authorization = `Bearer ${env.CONTEXT7_API_KEY}`;
    }

    const searchUrl = new URL('https://context7.com/api/v2/libs/search');
    searchUrl.searchParams.set('libraryName', libraryName);
    searchUrl.searchParams.set('query', query);

    const searchRes = await fetch(searchUrl, { headers, signal });
    if (!searchRes.ok) {
      throw new Error(`Context7 search HTTP ${searchRes.status}`);
    }
    const searchParsed = context7SearchSchema.parse(await searchRes.json());
    const topLib = searchParsed.results[0];
    if (!topLib) {
      return [];
    }

    const ctxUrl = new URL('https://context7.com/api/v2/context');
    ctxUrl.searchParams.set('libraryId', topLib.id);
    ctxUrl.searchParams.set('query', query);
    ctxUrl.searchParams.set('type', 'json');

    const ctxRes = await fetch(ctxUrl, { headers, signal });
    if (!ctxRes.ok) {
      throw new Error(`Context7 context HTTP ${ctxRes.status}`);
    }

    const rawText = await ctxRes.text();
    let snippetText = rawText.trim();
    try {
      const parsedJson: unknown = JSON.parse(rawText);
      const asArray = z.array(context7ContextItemSchema).safeParse(parsedJson);
      if (asArray.success && asArray.data.length > 0) {
        return asArray.data.slice(0, 3).map((item, idx) => {
          const content = (item.content ?? '').trim().slice(0, 2_800);
          return {
            sourceType: EXTERNAL_SOURCE_TYPES.DOCS,
            title: item.title?.trim() || `${topLib.title ?? libraryName} Docs #${idx + 1}`,
            url: item.source && /^https?:\/\//.test(item.source)
              ? item.source
              : `https://context7.com${topLib.id.startsWith('/') ? topLib.id : `/${topLib.id}`}`,
            domain: 'context7.com',
            content,
            snippet: content.replace(/\s+/g, ' ').slice(0, 260),
            provider: 'Context7',
          };
        });
      }
    } catch {
      // Plain text response from Context7
    }

    if (!snippetText) {
      return [];
    }
    return [
      {
        sourceType: EXTERNAL_SOURCE_TYPES.DOCS,
        title: `${topLib.title ?? libraryName} Documentation`,
        url: `https://context7.com${topLib.id.startsWith('/') ? topLib.id : `/${topLib.id}`}`,
        domain: 'context7.com',
        content: snippetText.slice(0, 4_000),
        snippet: snippetText.replace(/\s+/g, ' ').slice(0, 260),
        provider: 'Context7',
      },
    ];
  },
};

export async function lookupContext7Docs(
  query: string,
  signal: AbortSignal
): Promise<FallbackChainResult<ExternalEvidenceItem[]>> {
  const libraryName = detectContext7Library(query);
  if (!libraryName) {
    return { value: null, providerId: null, providerLabel: null, attempts: [] };
  }
  return runFallbackChain([context7Adapter], { libraryName, query }, signal, {
    perAdapterTimeoutMs: 5_000,
    totalTimeoutMs: 8_000,
    isEmpty: (items) => Array.isArray(items) && items.length === 0,
  });
}
