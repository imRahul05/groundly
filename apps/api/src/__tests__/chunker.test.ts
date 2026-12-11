import { describe, expect, it } from 'vitest';
import { CHUNK_TYPES } from '@groundly/shared';
import { chunkParsedPages } from '../services/chunker.js';

describe('Table-aware hierarchical Markdown chunker', () => {
  it('preserves heading hierarchy, page numbers, and intact Markdown tables', () => {
    const pages = [
      {
        pageNumber: 1,
        markdown: [
          '# Master Services Agreement',
          '## Section 3: Pricing',
          'Fees are billed annually in USD.',
          '',
          '| Tier | Annual Fee | Included Seats |',
          '| --- | --- | --- |',
          '| Starter | $12,000 | 10 |',
          '| Enterprise | $48,000 | 100 |',
        ].join('\n'),
      },
    ];

    const result = chunkParsedPages(pages, 'MSA');
    expect(result.tableCount).toBe(1);

    const tableChunk = result.chunks.find((c) => c.chunkType === CHUNK_TYPES.TABLE);
    expect(tableChunk).toBeDefined();
    expect(tableChunk?.pageNumber).toBe(1);
    expect(tableChunk?.sectionPath).toBe('Master Services Agreement > Section 3: Pricing');
    expect(tableChunk?.content).toContain('| Tier | Annual Fee | Included Seats |');
    expect(tableChunk?.content).toContain('| Enterprise | $48,000 | 100 |');
  });

  it('repeats table headers when splitting oversized tables across chunks', () => {
    const rows = Array.from(
      { length: 60 },
      (_, idx) =>
        `| SKU-${1000 + idx} | Enterprise Regional License Region ${idx} | $${(idx + 1) * 500}.00 | Net 30 |`
    );

    const pages = [
      {
        pageNumber: 4,
        markdown: [
          '## Appendix A: Rate Card',
          '| Code | Description | Unit Cost | Terms |',
          '| --- | --- | --- | --- |',
          ...rows,
        ].join('\n'),
      },
    ];

    const result = chunkParsedPages(pages, 'Rate Card');
    const tableChunks = result.chunks.filter((c) => c.chunkType === CHUNK_TYPES.TABLE);

    expect(tableChunks.length).toBeGreaterThan(1);
    for (const chunk of tableChunks) {
      expect(chunk.pageNumber).toBe(4);
      expect(chunk.content).toContain('| Code | Description | Unit Cost | Terms |');
      expect(chunk.content).toContain('[Section: Appendix A: Rate Card]');
    }
  });

  it('strips inline markdown wrappers from heading titles in sectionPath', () => {
    const pages = [
      {
        pageNumber: 1,
        markdown: [
          '# **HDFC ERGO General Insurance Company Limited**',
          '## **Policy Wording**',
          '### **my: Optima Secure**',
          'Waiting period is 36 months.',
        ].join('\n'),
      },
    ];

    const result = chunkParsedPages(pages, 'Policy');
    expect(result.chunks[0]?.sectionPath).toBe(
      'HDFC ERGO General Insurance Company Limited > Policy Wording > my: Optima Secure'
    );
    expect(result.chunks[0]?.sectionPath).not.toContain('**');
  });
});
