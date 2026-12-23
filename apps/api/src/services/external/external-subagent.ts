import type { ExternalCitation, TraceStep } from '@groundly/shared';
import { lookupContext7Docs } from './docs/context7.js';
import type { ExternalEvidenceItem } from './types.js';
import {
  extractDomain,
  formatExternalEvidenceBlock,
} from './url-extract.js';
import { fetchReferenceUrlWithFallback } from './url-fetch/index.js';
import { searchWebWithFallback } from './web-search/index.js';

export interface ExternalSubagentResult {
  evidenceBlock: string;
  sources: ExternalCitation[];
  providersUsed: string[];
}

/**
 * Orchestrates external URL fetching, Context7 live library docs, and live web
 * search in parallel, emitting live `TraceStep` updates rendered via shadcn's
 * `Subagent` (`Trace` + `TraceCollapsible`) component.
 */
export async function runExternalSubagent(params: {
  query: string;
  urls: readonly string[];
  enableWebSearch: boolean;
  signal: AbortSignal;
  onTrace: (step: TraceStep) => void;
}): Promise<ExternalSubagentResult> {
  const { query, urls, enableWebSearch, signal, onTrace } = params;
  const startedAt = Date.now();
  const isUrlOnly = urls.length > 0 && !enableWebSearch;
  const subagentName = isUrlOnly
    ? urls.length === 1
      ? 'Reading link'
      : `Reading ${urls.length} links`
    : 'Web & Docs Search';

  const initialTools = [
    ...urls.map((u) => `Reading ${extractDomain(u)}`),
    ...(enableWebSearch ? ['Searching live web & docs'] : []),
  ];

  onTrace({
    id: 'external-search',
    label: subagentName,
    detail: initialTools.join(' · '),
    status: 'running',
    subagent: {
      name: subagentName,
      modelLabel: 'Adapter Chain',
      tools: initialTools,
    },
  });

  const urlPromises = urls.map((url) =>
    fetchReferenceUrlWithFallback(url, signal)
  );

  // Context7 is free (1,000/mo + 20/day bonus): try Context7 FIRST for
  // library/framework queries and only spend Exa/Tavily credits if Context7
  // returns empty or the query is not a library docs question.
  const webAndDocsPromise = (async () => {
    if (!enableWebSearch) {
      return { docsResult: null, webResult: null };
    }
    const docsResult = await lookupContext7Docs(query, signal);
    if (docsResult.value && docsResult.value.length > 0) {
      return { docsResult, webResult: null };
    }
    const webResult = await searchWebWithFallback(query, signal);
    return { docsResult, webResult };
  })();

  const [urlResults, { docsResult, webResult }] = await Promise.all([
    Promise.all(urlPromises),
    webAndDocsPromise,
  ]);

  const items: ExternalEvidenceItem[] = [];
  const providersUsed = new Set<string>();
  const completedTools: string[] = [];

  for (const [idx, result] of urlResults.entries()) {
    const targetUrl = urls[idx] ?? '';
    const domain = extractDomain(targetUrl);
    if (result.value && result.providerLabel) {
      items.push(result.value);
      providersUsed.add(result.providerLabel);
      completedTools.push(`Read ${domain} via ${result.providerLabel}`);
    } else {
      completedTools.push(`Could not read ${domain}`);
    }
  }

  if (docsResult?.value && docsResult.value.length > 0 && docsResult.providerLabel) {
    items.push(...docsResult.value);
    providersUsed.add(docsResult.providerLabel);
    completedTools.push(
      `Found ${docsResult.value.length} doc snippet${docsResult.value.length === 1 ? '' : 's'} via ${docsResult.providerLabel}`
    );
  }

  if (webResult?.value && webResult.value.length > 0 && webResult.providerLabel) {
    items.push(...webResult.value);
    providersUsed.add(webResult.providerLabel);
    completedTools.push(
      `Found ${webResult.value.length} web result${webResult.value.length === 1 ? '' : 's'} via ${webResult.providerLabel}`
    );
  }

  const { evidenceBlock, citations } = formatExternalEvidenceBlock({ items });
  const providerList = Array.from(providersUsed);
  const durationMs = Date.now() - startedAt;

  const doneName = isUrlOnly
    ? citations.length === 1
      ? 'Read link'
      : `Read ${citations.length} links`
    : 'Web & Docs Search';

  onTrace({
    id: 'external-search',
    label: doneName,
    detail:
      citations.length > 0
        ? `Gathered ${citations.length} source${citations.length === 1 ? '' : 's'} (${providerList.join(', ')})`
        : 'No external sources could be retrieved.',
    status: citations.length > 0 ? 'done' : 'error',
    durationMs,
    subagent: {
      name: doneName,
      modelLabel: providerList.length > 0 ? providerList.join(' + ') : 'Fallback exhausted',
      tools: completedTools,
      summary:
        citations.length > 0
          ? citations.map((c) => `[${c.label}] ${c.title} (${c.domain})`).join(' · ')
          : 'All configured external adapters failed or returned empty results.',
    },
    externalSources: citations,
  });

  return {
    evidenceBlock,
    sources: citations,
    providersUsed: providerList,
  };
}
