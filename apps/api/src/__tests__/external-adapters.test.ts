import { beforeEach, describe, expect, it } from 'vitest';
import {
  EXTERNAL_SOURCE_TYPES,
  chatRequestSchema,
} from '@groundly/shared';
import {
  clearAllCircuits,
  isCircuitOpen,
} from '../services/external/circuit-breaker.js';
import { detectContext7Library } from '../services/external/docs/context7.js';
import { runFallbackChain } from '../services/external/fallback-chain.js';
import {
  assertPublicHttpUrl,
  isPrivateOrReservedIp,
} from '../services/external/ssrf-guard.js';
import type { ExternalAdapter } from '../services/external/types.js';
import {
  extractReadableFromHtml,
  extractUrlsFromText,
  formatExternalEvidenceBlock,
} from '../services/external/url-extract.js';

describe('external web, URL, and Context7 adapter layer', () => {
  beforeEach(() => {
    clearAllCircuits();
  });

  it('blocks private, loopback, link-local, and non-http URLs in SSRF guard', async () => {
    expect(isPrivateOrReservedIp('127.0.0.1')).toBe(true);
    expect(isPrivateOrReservedIp('169.254.169.254')).toBe(true);
    expect(isPrivateOrReservedIp('10.0.0.5')).toBe(true);
    expect(isPrivateOrReservedIp('192.168.1.10')).toBe(true);
    expect(isPrivateOrReservedIp('::1')).toBe(true);
    expect(isPrivateOrReservedIp('8.8.8.8')).toBe(false);

    await expect(assertPublicHttpUrl('http://localhost:4000/api')).rejects.toThrow();
    await expect(assertPublicHttpUrl('http://169.254.169.254/latest/meta-data')).rejects.toThrow();
    await expect(assertPublicHttpUrl('file:///etc/passwd')).rejects.toThrow();
  });

  it('extracts and deduplicates pasted URLs from prompt text', () => {
    const urls = extractUrlsFromText(
      'Check https://ui.shadcn.com/docs/components/base/kbd, and also https://ui.shadcn.com/docs/components/base/kbd.'
    );
    expect(urls).toEqual(['https://ui.shadcn.com/docs/components/base/kbd']);
  });

  it('extracts clean markdown from HTML while stripping scripts and navs', () => {
    const { title, markdown } = extractReadableFromHtml(`
      <html>
        <head><title>Kbd - shadcn/ui</title><style>body{color:red}</style></head>
        <body>
          <nav>Top Nav Noise</nav>
          <main>
            <h1>Kbd</h1>
            <p>Displays a keyboard shortcut badge.</p>
            <pre><code>npx shadcn@latest add kbd</code></pre>
            <script>alert('xss')</script>
          </main>
        </body>
      </html>
    `);
    expect(title).toBe('Kbd - shadcn/ui');
    expect(markdown).toContain('# Kbd');
    expect(markdown).toContain('npx shadcn@latest add kbd');
    expect(markdown).not.toContain('Top Nav Noise');
    expect(markdown).not.toContain('alert');
  });

  it('runs fallback chain across adapters and trips circuit breaker on 429 rate limits', async () => {
    let firstCalls = 0;
    const unconfigured: ExternalAdapter<string, string> = {
      id: 'skip-me',
      label: 'Unconfigured',
      isAvailable: () => false,
      execute: async () => 'never',
    };
    const rateLimited: ExternalAdapter<string, string> = {
      id: 'rate-limited',
      label: 'Primary',
      isAvailable: () => true,
      execute: async () => {
        firstCalls += 1;
        throw new Error('HTTP 429 rate limit exceeded');
      },
    };
    const healthyFallback: ExternalAdapter<string, string> = {
      id: 'fallback-ok',
      label: 'Fallback',
      isAvailable: () => true,
      execute: async (input) => `ok:${input}`,
    };

    const controller = new AbortController();
    const firstRun = await runFallbackChain(
      [unconfigured, rateLimited, healthyFallback],
      'hello',
      controller.signal
    );
    expect(firstRun.value).toBe('ok:hello');
    expect(firstRun.providerId).toBe('fallback-ok');
    expect(isCircuitOpen('rate-limited')).toBe(true);
    expect(firstCalls).toBe(1);

    // Second run skips the tripped adapter immediately without calling it again.
    const secondRun = await runFallbackChain(
      [rateLimited, healthyFallback],
      'world',
      controller.signal
    );
    expect(secondRun.value).toBe('ok:world');
    expect(firstCalls).toBe(1);
  });

  it('detects Context7 libraries for developer doc queries and skips general queries', () => {
    expect(detectContext7Library('How do I use shadcn Base UI kbd?')).toBe('shadcn-ui');
    expect(detectContext7Library('Next.js App Router caching')).toBe('next.js');
    expect(detectContext7Library('What is my health insurance waiting period?')).toBeNull();
  });

  it('formats nonce-tagged external evidence with W1 and D1 citation labels', () => {
    const { evidenceBlock, citations } = formatExternalEvidenceBlock({
      nonce: 'ext999',
      items: [
        {
          sourceType: EXTERNAL_SOURCE_TYPES.URL,
          title: 'Kbd - shadcn/ui',
          url: 'https://ui.shadcn.com/docs/components/base/kbd',
          domain: 'ui.shadcn.com',
          content: 'Kbd displays keyboard shortcuts.',
          snippet: 'Kbd displays keyboard shortcuts.',
          provider: 'Local Reader',
        },
        {
          sourceType: EXTERNAL_SOURCE_TYPES.DOCS,
          title: 'shadcn/ui Docs',
          url: 'https://context7.com/shadcn-ui',
          domain: 'context7.com',
          content: 'Install with npx shadcn@latest add kbd.',
          snippet: 'Install with npx shadcn@latest add kbd.',
          provider: 'Context7',
        },
      ],
    });

    expect(citations.map((c) => c.label)).toEqual(['W1', 'D1']);
    expect(evidenceBlock).toContain('<untrusted_external_evidence nonce="ext999">');
    expect(evidenceBlock).toContain('[W1] Kbd - shadcn/ui');
    expect(evidenceBlock).toContain('[D1] shadcn/ui Docs');
  });

  it('validates referenceUrls and enableWebSearch in chatRequestSchema', () => {
    const valid = chatRequestSchema.safeParse({
      messages: [{ role: 'user', content: 'Explain this page' }],
      referenceUrls: ['https://ui.shadcn.com/docs/components/base/kbd'],
      enableWebSearch: true,
    });
    expect(valid.success).toBe(true);

    const invalid = chatRequestSchema.safeParse({
      messages: [{ role: 'user', content: 'Explain' }],
      referenceUrls: ['javascript:alert(1)'],
    });
    expect(invalid.success).toBe(false);
  });
});
