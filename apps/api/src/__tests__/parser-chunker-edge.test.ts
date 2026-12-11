import { describe, expect, it } from 'vitest';
import { CHUNK_TYPES } from '@verilens/shared';
import {
  csvToMarkdownTable,
  decidePdfLlamaParseRouting,
  htmlToMarkdown,
  validateUploadedFile,
} from '../services/parser.js';
import { mapWithConcurrency } from '../services/providers.js';
import { chunkParsedPages } from '../services/chunker.js';

describe('Parser and chunker edge cases', () => {
  describe('csvToMarkdownTable', () => {
    it('handles RFC-4180 quoted multiline fields, escaped quotes, and pipe characters', () => {
      const csv = [
        'SKU,Notes,Route',
        '"ENT-100","Line 1\nLine 2","US | EU"',
        '"ENT-200","He said ""Approved""\nConfirmed","Primary | Backup"',
      ].join('\r\n');

      const markdown = csvToMarkdownTable(csv);
      const lines = markdown.split('\n');

      // Header + separator + 2 data rows (multiline field must stay on a single table row)
      expect(lines).toHaveLength(4);
      expect(lines[0]).toBe('| SKU | Notes | Route |');
      expect(lines[1]).toBe('| --- | --- | --- |');
      expect(lines[2]).toBe('| ENT-100 | Line 1 Line 2 | US \\| EU |');
      expect(lines[3]).toBe(
        '| ENT-200 | He said "Approved" Confirmed | Primary \\| Backup |'
      );
    });
  });

  describe('htmlToMarkdown', () => {
    it('preserves h1/h2 headings, GFM tables, lists, and decoded HTML entities', () => {
      const html = `
        <style>body { color: black; }</style>
        <script>alert('xss')</script>
        <h1>Security &amp; Compliance Guide</h1>
        <h2>Section &quot;A&quot;: Access Controls</h2>
        <p>All <strong>enterprise</strong> tenants must follow these controls:</p>
        <ul>
          <li>SSO &amp; MFA enforcement</li>
          <li>Quarterly key rotation</li>
        </ul>
        <ol>
          <li>Submit change request</li>
          <li>Verify audit log</li>
        </ol>
        <table>
          <thead>
            <tr><th>Control &amp; Scope</th><th>Target SLA</th></tr>
          </thead>
          <tbody>
            <tr><td>Critical Patch &quot;P0&quot;</td><td>24 hours</td></tr>
            <tr><td>High Severity | P1</td><td>72 hours</td></tr>
          </tbody>
        </table>
      `;

      const md = htmlToMarkdown(html);

      expect(md).not.toContain('alert(');
      expect(md).not.toContain('color: black');
      expect(md).toContain('# Security & Compliance Guide');
      expect(md).toContain('## Section "A": Access Controls');
      expect(md).toContain('**enterprise**');
      expect(md).toContain('- SSO & MFA enforcement');
      expect(md).toContain('- Quarterly key rotation');
      expect(md).toContain('1. Submit change request');
      expect(md).toContain('2. Verify audit log');
      expect(md).toContain('| Control & Scope | Target SLA |');
      expect(md).toContain('| --- | --- |');
      expect(md).toContain('| Critical Patch "P0" | 24 hours |');
      expect(md).toContain('| High Severity \\| P1 | 72 hours |');
    });
  });

  describe('validateUploadedFile', () => {
    it('rejects whitespace-only .md, .txt, and .csv files', async () => {
      const whitespaceBuffer = Buffer.from('   \n\t\r\n  ', 'utf8');

      await expect(
        validateUploadedFile(whitespaceBuffer, 'empty.md')
      ).rejects.toThrow(/empty or contains only whitespace/i);

      await expect(
        validateUploadedFile(whitespaceBuffer, 'blank.txt')
      ).rejects.toThrow(/empty or contains only whitespace/i);

      await expect(
        validateUploadedFile(whitespaceBuffer, 'blank.csv')
      ).rejects.toThrow(/empty or contains only whitespace/i);
    });

    it('rejects fake .pdf files without valid PDF magic bytes', async () => {
      const fakePdfBuffer = Buffer.from(
        'Not actually a PDF document, just plain text.',
        'utf8'
      );

      await expect(
        validateUploadedFile(fakePdfBuffer, 'spoofed-contract.pdf')
      ).rejects.toThrow(/File signature mismatch|valid PDF magic bytes/i);
    });

    it('accepts valid non-empty .md, .txt, and .csv files with accurate MIME types', async () => {
      const mdResult = await validateUploadedFile(
        Buffer.from('# Policy\nActive text.', 'utf8'),
        'policy.md'
      );
      expect(mdResult).toEqual({ ext: '.md', mimeType: 'text/markdown' });

      const txtResult = await validateUploadedFile(
        Buffer.from('Plain text content.', 'utf8'),
        'notes.txt'
      );
      expect(txtResult).toEqual({ ext: '.txt', mimeType: 'text/plain' });

      const csvResult = await validateUploadedFile(
        Buffer.from('ColA,ColB\n1,2\n', 'utf8'),
        'rates.csv'
      );
      expect(csvResult).toEqual({ ext: '.csv', mimeType: 'text/csv' });
    });
  });

  describe('chunkParsedPages cross-page continuity', () => {
    it('carries table headers and separator across page breaks without double-counting tables', () => {
      const pages = [
        {
          pageNumber: 1,
          markdown: [
            '# Annual Financial Report',
            '## Regional Revenue Breakdown',
            '',
            '| Region | Q1 Revenue | Q2 Revenue |',
            '| --- | --- | --- |',
            '| North America | $4,200,000 | $4,550,000 |',
            '| EMEA | $2,800,000 | $3,100,000 |',
          ].join('\n'),
        },
        {
          pageNumber: 2,
          markdown: [
            '| APAC | $1,950,000 | $2,250,000 |',
            '| LATAM | $720,000 | $840,000 |',
          ].join('\n'),
        },
      ];

      const result = chunkParsedPages(pages, 'Annual Financial Report');

      expect(result.tableCount).toBe(1);
      expect(result.chunks).toHaveLength(2);

      const page1Chunk = result.chunks[0];
      const page2Chunk = result.chunks[1];

      expect(page1Chunk?.chunkType).toBe(CHUNK_TYPES.TABLE);
      expect(page1Chunk?.pageNumber).toBe(1);

      expect(page2Chunk?.chunkType).toBe(CHUNK_TYPES.TABLE);
      expect(page2Chunk?.pageNumber).toBe(2);
      expect(page2Chunk?.sectionPath).toBe(
        'Annual Financial Report > Regional Revenue Breakdown'
      );
      expect(page2Chunk?.content).toContain('| Region | Q1 Revenue | Q2 Revenue |');
      expect(page2Chunk?.content).toContain('| --- | --- | --- |');
      expect(page2Chunk?.content).toContain('| APAC | $1,950,000 | $2,250,000 |');
      expect(page2Chunk?.content).toContain('| LATAM | $720,000 | $840,000 |');
    });

    it('propagates trailing prose overlap across page breaks under the same heading and resets on a new heading', () => {
      const page1Tail =
        'All undisputed enterprise invoices must be settled within 30 calendar days of receipt via ACH transfer.';
      const pages = [
        {
          pageNumber: 1,
          markdown: [
            '# Commercial Terms',
            '## Billing & Payment',
            `Invoices are issued electronically on the first business day of each billing cycle. ${page1Tail}`,
          ].join('\n'),
        },
        {
          pageNumber: 2,
          markdown:
            'Late balances accrue simple interest at 1.5% per month until settled in full.',
        },
        {
          pageNumber: 3,
          markdown: [
            '## Confidentiality',
            'Each party shall protect confidential disclosures with reasonable care for five years.',
          ].join('\n'),
        },
      ];

      const result = chunkParsedPages(pages, 'Commercial Terms');
      expect(result.chunks).toHaveLength(3);

      const page2Chunk = result.chunks.find((c) => c.pageNumber === 2);
      expect(page2Chunk).toBeDefined();
      expect(page2Chunk?.chunkType).toBe(CHUNK_TYPES.TEXT);
      expect(page2Chunk?.sectionPath).toBe('Commercial Terms > Billing & Payment');
      expect(page2Chunk?.content).toContain(page1Tail);
      expect(page2Chunk?.content).toContain(
        'Late balances accrue simple interest at 1.5% per month until settled in full.'
      );

      // New heading on page 3 must clear trailing prose from the previous section
      const page3Chunk = result.chunks.find((c) => c.pageNumber === 3);
      expect(page3Chunk).toBeDefined();
      expect(page3Chunk?.sectionPath).toBe('Commercial Terms > Confidentiality');
      expect(page3Chunk?.content).not.toContain('Late balances accrue simple interest');
    });
  });

  describe('decidePdfLlamaParseRouting', () => {
    it('fast-paths large digital PDFs (>20 pages with clean text) locally without LlamaParse', () => {
      const extractedPages = Array.from({ length: 65 }, (_, idx) => ({
        pageNumber: idx + 1,
        markdown: 'Policy wording clause text with clear coverage limits and exclusions. '.repeat(25),
      }));

      const decision = decidePdfLlamaParseRouting({
        totalPages: 65,
        extractedPages,
      });

      expect(decision.useLlamaParse).toBe(false);
      expect(decision.reason).toBe('large-digital-fast-path');
      expect(decision.avgCharsPerPage).toBeGreaterThanOrEqual(120);
    });

    it('routes scanned or image-only PDFs to LlamaParse regardless of page count', () => {
      const decision = decidePdfLlamaParseRouting({
        totalPages: 45,
        extractedPages: [{ pageNumber: 1, markdown: 'Cover' }],
      });

      expect(decision.useLlamaParse).toBe(true);
      expect(decision.reason).toBe('scanned-or-sparse');
      expect(decision.timeoutMs).toBe(40_000);
    });

    it('routes small-to-medium digital PDFs (<=20 pages) to LlamaParse with bounded timeout', () => {
      const extractedPages = Array.from({ length: 12 }, (_, idx) => ({
        pageNumber: idx + 1,
        markdown: 'Detailed financial statement row values and notes. '.repeat(20),
      }));

      const decision = decidePdfLlamaParseRouting({
        totalPages: 12,
        extractedPages,
      });

      expect(decision.useLlamaParse).toBe(true);
      expect(decision.reason).toBe('small-or-medium');
      expect(decision.timeoutMs).toBe(22_000);
    });
  });

  describe('mapWithConcurrency', () => {
    it('preserves exact input order while bounding active workers', async () => {
      const delays = [45, 5, 30, 10, 25, 1];
      let active = 0;
      let peakActive = 0;

      const results = await mapWithConcurrency(delays, 3, async (delayMs, idx) => {
        active++;
        peakActive = Math.max(peakActive, active);
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        active--;
        return `item-${idx}`;
      });

      expect(peakActive).toBeLessThanOrEqual(3);
      expect(peakActive).toBeGreaterThan(1);
      expect(results).toEqual([
        'item-0',
        'item-1',
        'item-2',
        'item-3',
        'item-4',
        'item-5',
      ]);
    });
  });
});
