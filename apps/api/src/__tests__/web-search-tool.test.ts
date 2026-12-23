import { afterEach, describe, expect, it, vi } from 'vitest';
import type { TraceStep } from '@groundly/shared';
import {
  EXTERNAL_TOOL_DEFINITIONS,
  WEB_SEARCH_SCOPES,
  readUrlTool,
  webSearchTool,
} from '../services/external/tools.js';
import {
  decideWebSearchToolCall,
  isClearlyDocumentOnlyPrompt,
  isConversationalNoSearchPrompt,
} from '../services/external/web-intent.js';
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

  it('short-circuits greetings, acknowledgements, and formatting follow-ups at 0ms', () => {
    expect(isConversationalNoSearchPrompt('hi')).toBe(true);
    expect(isConversationalNoSearchPrompt('Hello!')).toBe(true);
    expect(isConversationalNoSearchPrompt('thanks')).toBe(true);
    expect(isConversationalNoSearchPrompt('okay got it')).toBe(true);
    expect(isConversationalNoSearchPrompt('make it shorter')).toBe(true);

    expect(
      isConversationalNoSearchPrompt('What is the latest IRDAI waiting period?')
    ).toBe(false);
    expect(
      isConversationalNoSearchPrompt('Next.js 16 proxy middleware docs')
    ).toBe(false);
  });

  it('never calls web_search for greetings even when helperModel is omitted', async () => {
    const decision = await decideWebSearchToolCall({
      query: 'hello',
      recentHistory: [],
      activeDocumentCount: 1,
      hasExplicitDocScope: false,
      helperModel: null,
      signal: new AbortController().signal,
    });
    expect(decision.shouldCallWebSearch).toBe(false);
    expect(decision.searchQuery).toBeNull();
  });

  it('keeps document and chart questions on document RAG instead of searching the web', async () => {
    const titles = ['PolicyWordings_myOptimaSecure.pdf'];
    expect(
      isClearlyDocumentOnlyPrompt(
        'Show me a chart of the coverages in the policy',
        titles
      )
    ).toBe(true);
    expect(
      isClearlyDocumentOnlyPrompt(
        'Is my OptimaSecure policy covering pre-existing diseases?',
        titles
      )
    ).toBe(true);
    expect(
      isClearlyDocumentOnlyPrompt(
        'Compare my policy with the latest 2026 IRDAI rules',
        titles
      )
    ).toBe(false);

    const decision = await decideWebSearchToolCall({
      query: 'Show me a chart of the coverages in the policy',
      recentHistory: [],
      activeDocumentCount: 1,
      activeDocTitles: titles,
      hasExplicitDocScope: false,
      helperModel: null,
      signal: new AbortController().signal,
    });
    expect(decision.shouldCallWebSearch).toBe(false);
  });

  it('emits customer-friendly, vendor-free trace messages when searching the web', async () => {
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
      domain: 'example.com',
      item: {
        sourceType: 'url',
        title: 'Example Policy Page',
        url: 'https://example.com/policy',
        domain: 'example.com',
        snippet: 'Coverage details from example.com.',
        content: 'Coverage details from example.com.',
        provider: 'Firecrawl',
      },
    });

    const traces: TraceStep[] = [];
    const result = await runExternalSubagent({
      query: 'Summarize this link',
      urls: ['https://example.com/policy'],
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
