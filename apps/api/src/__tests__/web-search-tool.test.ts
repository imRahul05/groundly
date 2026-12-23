import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TraceStep } from '@groundly/shared';
import {
  EXTERNAL_TOOL_DEFINITIONS,
  WEB_SEARCH_SCOPES,
  readUrlTool,
  webSearchTool,
} from '../services/external/tools.js';
import { runExternalSubagent } from '../services/external/external-subagent.js';

const FORBIDDEN_VENDOR_NAMES =
  /\b(?:exa|tavily|firecrawl|brave|context7|jina|adapter chain)\b/i;

describe('universal external tools', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('registers web_search and read_url as first-class Zod-validated tools', () => {
    expect(EXTERNAL_TOOL_DEFINITIONS.map((t) => t.name)).toEqual([
      'web_search',
      'read_url',
    ]);
    expect(
      webSearchTool.inputSchema.safeParse({ query: 'latest IRDAI rules' })
        .success
    ).toBe(true);
    expect(webSearchTool.inputSchema.safeParse({ query: '' }).success).toBe(
      false
    );
    expect(
      readUrlTool.inputSchema.safeParse({ url: 'https://example.com/policy' })
        .success
    ).toBe(true);
    expect(readUrlTool.inputSchema.safeParse({ url: 'not-a-url' }).success).toBe(
      false
    );
  });

  it('emits customer-friendly, vendor-free trace messages with structured sources for web search', async () => {
    vi.spyOn(webSearchTool, 'execute').mockResolvedValue({
      sourceKind: 'web',
      items: [
        {
          sourceType: 'web',
          title: 'IRDAI Health Insurance Guidelines 2026',
          url: 'https://irdai.gov.in/guidelines',
          domain: 'irdai.gov.in',
          snippet: 'Pre-existing disease waiting period is capped at 36 months.',
          content: 'Pre-existing disease waiting period is capped at 36 months.',
          provider: 'Exa',
        },
      ],
    });

    const traces: TraceStep[] = [];
    const result = await runExternalSubagent({
      query: 'IRDAI health insurance waiting period 2026',
      urls: [],
      enableWebSearch: true,
      webSearchScope: WEB_SEARCH_SCOPES.WEB,
      signal: new AbortController().signal,
      onTrace: (step) => traces.push(step),
    });

    expect(result.sources).toHaveLength(1);
    expect(result.sources[0]?.provider).toBe('Web');
    expect(traces).toHaveLength(2);
    expect(traces[0]?.label).toBe('Reading the web');
    expect(traces[1]?.label).toBe('Searched the web');
    expect(traces[1]?.externalSources).toHaveLength(1);
    expect(traces[1]?.subagent?.summary).toBeUndefined();

    const serialized = JSON.stringify({ traces, sources: result.sources });
    expect(serialized).not.toMatch(FORBIDDEN_VENDOR_NAMES);
  });

  it('emits customer-friendly, vendor-free trace messages when going through a link', async () => {
    vi.spyOn(readUrlTool, 'execute').mockResolvedValue({
      domain: 'imrahul.me',
      item: {
        sourceType: 'url',
        title: 'Rahul Kumar — Portfolio',
        url: 'https://imrahul.me',
        domain: 'imrahul.me',
        snippet: 'Full-stack AI engineer portfolio.',
        content: 'Full-stack AI engineer portfolio.',
        provider: 'Firecrawl',
      },
    });

    const traces: TraceStep[] = [];
    const result = await runExternalSubagent({
      query: 'Check Rahul portfolio',
      urls: ['https://imrahul.me'],
      enableWebSearch: false,
      signal: new AbortController().signal,
      onTrace: (step) => traces.push(step),
    });

    expect(result.sources).toHaveLength(1);
    expect(result.sources[0]?.provider).toBe('Link');
    expect(traces[0]?.label).toBe('Going through the link');
    expect(traces[1]?.label).toBe('Read link');
    expect(JSON.stringify({ traces, sources: result.sources })).not.toMatch(
      FORBIDDEN_VENDOR_NAMES
    );
  });
});
