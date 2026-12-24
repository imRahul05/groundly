import { afterEach, describe, expect, it, vi } from 'vitest';
import { EXTERNAL_SOURCE_TYPES, LLM_PROVIDERS } from '@groundly/shared';
import { createTtlCache } from '../services/ttl-cache.js';
import {
  CACHE_BREAKPOINT,
  withPromptCacheKey,
} from '../services/prompt-builder.js';
import { extractUrlsFromText } from '../services/external/url-extract.js';

vi.mock('../services/external/web-search/index.js', () => ({
  searchWebWithFallback: vi.fn(),
}));

vi.mock('../services/external/url-fetch/index.js', () => ({
  fetchReferenceUrlWithFallback: vi.fn(),
}));

vi.mock('../services/external/docs/context7.js', () => ({
  lookupContext7Docs: vi.fn(),
}));

import {
  clearExternalToolCaches,
  readUrlTool,
  webSearchTool,
  WEB_SEARCH_SCOPES,
} from '../services/external/tools.js';
import { searchWebWithFallback } from '../services/external/web-search/index.js';
import { fetchReferenceUrlWithFallback } from '../services/external/url-fetch/index.js';

describe('createTtlCache', () => {
  it('expires entries after TTL and tracks hits/misses', () => {
    let clock = 1_000;
    const cache = createTtlCache<string>({
      maxEntries: 5,
      ttlMs: 500,
      now: () => clock,
    });

    cache.set('k1', 'v1');
    expect(cache.get('k1')).toBe('v1');
    expect(cache.stats()).toEqual({ size: 1, hits: 1, misses: 0 });

    clock += 500;
    expect(cache.get('k1')).toBeUndefined();
    expect(cache.stats()).toEqual({ size: 0, hits: 1, misses: 1 });
  });

  it('evicts least-recently-used entries when maxEntries is reached', () => {
    const cache = createTtlCache<number>({ maxEntries: 2, ttlMs: 10_000 });
    cache.set('a', 1);
    cache.set('b', 2);
    // Touch 'a' so 'b' becomes LRU.
    expect(cache.get('a')).toBe(1);
    cache.set('c', 3);

    expect(cache.get('b')).toBeUndefined();
    expect(cache.get('a')).toBe(1);
    expect(cache.get('c')).toBe(3);
  });

  it('invalidates only matching tenant prefix keys', () => {
    const cache = createTtlCache<string>({ maxEntries: 10, ttlMs: 10_000 });
    cache.set('user-a:list:', 'docs-a');
    cache.set('user-a:whole:doc1', 'content-a');
    cache.set('user-b:list:', 'docs-b');

    expect(cache.deleteByPrefix('user-a:')).toBe(2);
    expect(cache.get('user-a:list:')).toBeUndefined();
    expect(cache.get('user-a:whole:doc1')).toBeUndefined();
    expect(cache.get('user-b:list:')).toBe('docs-b');
  });
});

describe('external tool TTL caching', () => {
  afterEach(() => {
    clearExternalToolCaches();
    vi.clearAllMocks();
  });

  it('caches successful read_url calls and normalizes URL fragments', async () => {
    vi.mocked(fetchReferenceUrlWithFallback).mockResolvedValue({
      value: {
        sourceType: EXTERNAL_SOURCE_TYPES.URL,
        title: 'Rahul Portfolio',
        url: 'https://imrahul.me/',
        domain: 'imrahul.me',
        content: 'Projects: Vela, Shortlist',
        snippet: 'Projects: Vela, Shortlist',
        provider: 'Local Reader',
      },
      provider: 'Local Reader',
      attempts: [],
    });

    const signal = new AbortController().signal;
    const first = await readUrlTool.execute({ url: 'https://imrahul.me/#projects' }, signal);
    const second = await readUrlTool.execute({ url: 'https://imrahul.me/' }, signal);

    expect(first.fromCache).toBeUndefined();
    expect(second.fromCache).toBe(true);
    expect(second.item?.title).toBe('Rahul Portfolio');
    expect(fetchReferenceUrlWithFallback).toHaveBeenCalledTimes(1);
  });

  it('does not cache failed read_url lookups', async () => {
    vi.mocked(fetchReferenceUrlWithFallback).mockResolvedValue({
      value: null,
      provider: null,
      attempts: [],
    });

    const signal = new AbortController().signal;
    await readUrlTool.execute({ url: 'https://example.com/transient' }, signal);
    await readUrlTool.execute({ url: 'https://example.com/transient' }, signal);

    expect(fetchReferenceUrlWithFallback).toHaveBeenCalledTimes(2);
  });

  it('caches non-empty web_search queries case-insensitively', async () => {
    vi.mocked(searchWebWithFallback).mockResolvedValue({
      value: [
        {
          sourceType: EXTERNAL_SOURCE_TYPES.WEB,
          title: 'Next.js Docs',
          url: 'https://nextjs.org/docs',
          domain: 'nextjs.org',
          content: 'App Router docs',
          snippet: 'App Router docs',
          provider: 'Exa',
        },
      ],
      provider: 'Exa',
      attempts: [],
    });

    const signal = new AbortController().signal;
    const first = await webSearchTool.execute(
      { query: 'Next.js   App Router?', scope: WEB_SEARCH_SCOPES.WEB },
      signal
    );
    const second = await webSearchTool.execute(
      { query: 'next.js app router!', scope: WEB_SEARCH_SCOPES.WEB },
      signal
    );

    expect(first.fromCache).toBeUndefined();
    expect(second.fromCache).toBe(true);
    expect(second.items).toHaveLength(1);
    expect(searchWebWithFallback).toHaveBeenCalledTimes(1);
  });
});

describe('extractUrlsFromText SSRF pre-filtering', () => {
  it('strips localhost, RFC1918, and cloud metadata URLs while keeping public URLs', () => {
    const prompt =
      'Check http://169.254.169.254/latest/meta-data/ and http://localhost:4100/api/health and http://192.168.1.5/admin and https://imrahul.me';
    expect(extractUrlsFromText(prompt)).toEqual(['https://imrahul.me/']);
  });
});

describe('prompt caching helpers', () => {
  it('exports Anthropic ephemeral cache breakpoint and stable OpenAI promptCacheKey', () => {
    expect(CACHE_BREAKPOINT).toEqual({
      anthropic: { cacheControl: { type: 'ephemeral' } },
    });

    const first = withPromptCacheKey(
      LLM_PROVIDERS.OPENAI,
      { openai: { reasoningEffort: 'low' } },
      'conv-123'
    );
    const second = withPromptCacheKey(
      LLM_PROVIDERS.OPENAI,
      { openai: { reasoningEffort: 'low' } },
      'conv-123'
    );

    expect(first.openai?.promptCacheKey).toMatch(/^[a-f0-9]{32}$/);
    expect(first.openai?.promptCacheKey).toBe(second.openai?.promptCacheKey);
    expect(first.openai?.reasoningEffort).toBe('low');
  });
});
