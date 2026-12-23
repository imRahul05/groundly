import type { ExternalCitation, TraceStep } from '@groundly/shared';
import type { ExternalEvidenceItem } from './types.js';
import {
  extractDomain,
  formatExternalEvidenceBlock,
} from './url-extract.js';
import {
  WEB_SEARCH_SCOPES,
  readUrlTool,
  webSearchTool,
  type WebSearchScope,
} from './tools.js';

export interface ExternalSubagentResult {
  evidenceBlock: string;
  sources: ExternalCitation[];
}

/**
 * Executes Groundly's `read_url` and `web_search` tools in parallel, emitting
 * customer-friendly, vendor-free progress traces (never exposing internal
 * search/scraping providers to end users).
 */
export async function runExternalSubagent(params: {
  query: string;
  urls: readonly string[];
  enableWebSearch: boolean;
  webSearchScope?: WebSearchScope;
  signal: AbortSignal;
  onTrace: (step: TraceStep) => void;
}): Promise<ExternalSubagentResult> {
  const {
    query,
    urls,
    enableWebSearch,
    webSearchScope = WEB_SEARCH_SCOPES.WEB,
    signal,
    onTrace,
  } = params;

  if (urls.length === 0 && !enableWebSearch) {
    return { evidenceBlock: '', sources: [] };
  }

  const startedAt = Date.now();
  const isUrlOnly = urls.length > 0 && !enableWebSearch;
  const isDocsSearch =
    enableWebSearch && webSearchScope === WEB_SEARCH_SCOPES.DOCS;

  const runningLabel = isUrlOnly
    ? urls.length === 1
      ? 'Going through the link'
      : `Going through ${urls.length} links`
    : urls.length > 0
      ? 'Reading the web & links'
      : isDocsSearch
        ? 'Checking documentation'
        : 'Reading the web';

  const initialSteps = [
    ...urls.map((u) => `Reading ${extractDomain(u)}`),
    ...(enableWebSearch
      ? [
          isDocsSearch
            ? `Looking up documentation for "${query.slice(0, 80)}"`
            : `Searching for "${query.slice(0, 80)}"`,
        ]
      : []),
  ];

  onTrace({
    id: 'external-search',
    label: runningLabel,
    detail: initialSteps.join(' · '),
    status: 'running',
    subagent: {
      name: runningLabel,
      modelLabel: isUrlOnly ? 'Link' : 'Web',
      tools: initialSteps,
    },
  });

  const urlPromises = urls.map((url) => readUrlTool.execute({ url }, signal));
  const webPromise = enableWebSearch
    ? webSearchTool.execute({ query, scope: webSearchScope }, signal)
    : Promise.resolve(null);

  const [urlResults, webResult] = await Promise.all([
    Promise.all(urlPromises),
    webPromise,
  ]);

  const items: ExternalEvidenceItem[] = [];
  const completedSteps: string[] = [];

  for (const result of urlResults) {
    if (result.item) {
      items.push(result.item);
      completedSteps.push(`Read ${result.domain}`);
    } else {
      completedSteps.push(`Could not open ${result.domain}`);
    }
  }

  if (webResult && webResult.items.length > 0) {
    items.push(...webResult.items);
    const count = webResult.items.length;
    if (webResult.sourceKind === 'docs') {
      completedSteps.push(
        `Reviewed ${count} documentation section${count === 1 ? '' : 's'}`
      );
    } else {
      completedSteps.push(
        `Checked ${count} web page${count === 1 ? '' : 's'}`
      );
    }
  }

  const { evidenceBlock, citations: rawCitations } = formatExternalEvidenceBlock({
    items,
  });
  const citations: ExternalCitation[] = rawCitations.map((c) => {
    const publicProvider =
      c.sourceType === 'docs'
        ? 'Docs'
        : c.sourceType === 'url'
          ? 'Link'
          : 'Web';
    return {
      ...c,
      id: `${c.sourceType}-${c.label}`,
      provider: publicProvider,
    };
  });
  const durationMs = Date.now() - startedAt;

  const doneLabel = isUrlOnly
    ? citations.length === 1
      ? 'Read link'
      : `Read ${citations.length} links`
    : urls.length > 0
      ? 'Read the web & links'
      : webResult?.sourceKind === 'docs'
        ? 'Checked documentation'
        : 'Searched the web';

  onTrace({
    id: 'external-search',
    label: doneLabel,
    detail:
      citations.length > 0
        ? `Reviewed ${citations.length} source${citations.length === 1 ? '' : 's'}`
        : 'No relevant external pages found.',
    status: citations.length > 0 ? 'done' : 'error',
    durationMs,
    subagent: {
      name: doneLabel,
      modelLabel: isUrlOnly ? 'Link' : 'Web',
      tools: completedSteps,
      summary:
        citations.length > 0
          ? citations
              .map((c) => `[${c.label}] ${c.title} (${c.domain})`)
              .join(' · ')
          : undefined,
    },
  });

  return {
    evidenceBlock,
    sources: citations,
  };
}
