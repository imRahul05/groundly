import { z } from 'zod';
import { EXTERNAL_SOURCE_TYPES } from '@groundly/shared';
import { env } from '../../../config/env.js';
import { runFallbackChain } from '../fallback-chain.js';
import { assertPublicHttpUrl, fetchPublicText } from '../ssrf-guard.js';
import type { ExternalAdapter, ExternalEvidenceItem, FallbackChainResult } from '../types.js';
import { extractDomain, extractReadableFromHtml } from '../url-extract.js';

const MIN_USEFUL_MARKDOWN_CHARS = 120;
const MAX_URL_CONTENT_CHARS = 12_000;

const exaContentsResponseSchema = z.object({
  results: z
    .array(
      z.object({
        title: z.string().optional(),
        url: z.string().optional(),
        text: z.string().optional(),
      })
    )
    .default([]),
});

function buildSnippet(markdown: string): string {
  return markdown.replace(/\s+/g, ' ').trim().slice(0, 260);
}

const localReadabilityAdapter: ExternalAdapter<string, ExternalEvidenceItem> = {
  id: 'url-local',
  label: 'Local Reader',
  isAvailable: () => true,
  async execute(rawUrl, signal) {
    const { finalUrl, contentType, text } = await fetchPublicText(rawUrl, signal);
    const isHtml = contentType.toLowerCase().includes('html');
    const extracted = isHtml
      ? extractReadableFromHtml(text, finalUrl)
      : { title: '', markdown: text.trim() };

    if (extracted.markdown.length < MIN_USEFUL_MARKDOWN_CHARS) {
      throw new Error('Page returned too little readable text (likely JS-rendered)');
    }

    const domain = extractDomain(finalUrl);
    const content = extracted.markdown.slice(0, MAX_URL_CONTENT_CHARS);
    return {
      sourceType: EXTERNAL_SOURCE_TYPES.URL,
      title: extracted.title || domain,
      url: finalUrl,
      domain,
      content,
      snippet: buildSnippet(content),
      provider: 'Local Reader',
    };
  },
};

const jinaReaderAdapter: ExternalAdapter<string, ExternalEvidenceItem> = {
  id: 'url-jina',
  label: 'Jina Reader',
  isAvailable: () => true,
  async execute(rawUrl, signal) {
    const safeUrl = (await assertPublicHttpUrl(rawUrl)).toString();
    const headers: Record<string, string> = {
      Accept: 'text/plain',
      'X-Return-Format': 'markdown',
    };
    if (env.JINA_API_KEY) {
      headers.Authorization = `Bearer ${env.JINA_API_KEY}`;
    }

    const response = await fetch(`https://r.jina.ai/${safeUrl}`, {
      method: 'GET',
      headers,
      signal,
    });
    if (!response.ok) {
      throw new Error(`Jina Reader HTTP ${response.status}`);
    }

    const body = (await response.text()).trim();
    if (body.length < MIN_USEFUL_MARKDOWN_CHARS) {
      throw new Error('Jina Reader returned empty content');
    }

    const titleMatch = body.match(/^Title:\s*(.+)$/m);
    const domain = extractDomain(safeUrl);
    const content = body.slice(0, MAX_URL_CONTENT_CHARS);
    return {
      sourceType: EXTERNAL_SOURCE_TYPES.URL,
      title: titleMatch?.[1]?.trim() || domain,
      url: safeUrl,
      domain,
      content,
      snippet: buildSnippet(content),
      provider: 'Jina Reader',
    };
  },
};

const exaContentsAdapter: ExternalAdapter<string, ExternalEvidenceItem> = {
  id: 'url-exa',
  label: 'Exa Fetch',
  isAvailable: () => env.EXA_API_KEY.length > 0,
  async execute(rawUrl, signal) {
    const safeUrl = (await assertPublicHttpUrl(rawUrl)).toString();
    const response = await fetch('https://api.exa.ai/contents', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': env.EXA_API_KEY,
      },
      body: JSON.stringify({
        urls: [safeUrl],
        text: { maxCharacters: MAX_URL_CONTENT_CHARS },
      }),
      signal,
    });
    if (!response.ok) {
      throw new Error(`Exa Contents HTTP ${response.status}`);
    }

    const parsed = exaContentsResponseSchema.parse(await response.json());
    const first = parsed.results[0];
    const content = first?.text?.trim() ?? '';
    if (content.length < MIN_USEFUL_MARKDOWN_CHARS) {
      throw new Error('Exa Contents returned empty text');
    }

    const url = first?.url || safeUrl;
    const domain = extractDomain(url);
    return {
      sourceType: EXTERNAL_SOURCE_TYPES.URL,
      title: first?.title?.trim() || domain,
      url,
      domain,
      content: content.slice(0, MAX_URL_CONTENT_CHARS),
      snippet: buildSnippet(content),
      provider: 'Exa',
    };
  },
};

export const URL_FETCH_ADAPTERS: readonly ExternalAdapter<
  string,
  ExternalEvidenceItem
>[] = [localReadabilityAdapter, jinaReaderAdapter, exaContentsAdapter];

/** Fetches a reference URL cleanly through Local -> Jina -> Exa fallback chain. */
export async function fetchReferenceUrlWithFallback(
  url: string,
  signal: AbortSignal
): Promise<FallbackChainResult<ExternalEvidenceItem>> {
  return runFallbackChain(URL_FETCH_ADAPTERS, url, signal, {
    perAdapterTimeoutMs: 6_000,
    totalTimeoutMs: 14_000,
  });
}
