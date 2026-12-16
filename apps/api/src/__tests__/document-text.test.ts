import { describe, expect, it } from 'vitest';
import { chunkParsedPages } from '../services/chunker.js';
import { toPages, toTextSegments } from '../services/document-text.js';

function rebuild(pages: { pageNumber: number; markdown: string }[]) {
  const { chunks } = chunkParsedPages(pages, 'Handbook');
  return toTextSegments(
    chunks.map((chunk) => ({ ...chunk, id: `chunk-${chunk.chunkIndex}` })),
    'Handbook'
  );
}

function readAloud(segments: ReturnType<typeof rebuild>): string {
  return segments.map((s) => s.content.slice(s.repeatedChars)).join('\n');
}

const sentences = (from: number, to: number): string[] =>
  Array.from(
    { length: to - from },
    (_, i) => `Clause ${from + i} sets a limit of ${(from + i) * 7} days.`
  );

function expectEachOnce(text: string, expected: string[]): void {
  for (const sentence of expected) {
    expect([sentence, text.split(sentence).length - 1]).toEqual([sentence, 1]);
  }
}

describe('rebuilding document text from passages', () => {
  it('shows one very long paragraph once, without the overlap', () => {
    const all = sentences(100, 220);
    const segments = rebuild([{ pageNumber: 1, markdown: all.join(' ') }]);
    expect(segments.length).toBeGreaterThan(3);
    expect(segments.slice(1).every((s) => s.repeatedChars > 0)).toBe(true);
    expectEachOnce(readAloud(segments), all);
  });

  it('shows many paragraphs once, across pages', () => {
    const first = sentences(100, 160);
    const second = sentences(160, 230);
    const segments = rebuild([
      { pageNumber: 1, markdown: `# Terms\n\n${first.join('\n\n')}` },
      { pageNumber: 2, markdown: second.join('\n\n') },
    ]);
    expectEachOnce(readAloud(segments), [...first, ...second]);
    expect(new Set(segments.map((s) => s.pageNumber))).toEqual(new Set([1, 2]));
  });

  it('keeps tables whole and drops the section line', () => {
    const segments = rebuild([
      {
        pageNumber: 1,
        markdown:
          '# Fees [2026]\n\nFees apply yearly.\n\n| Plan | Fee |\n| --- | --- |\n| Basic | 10 |\n\nFees apply yearly.',
      },
    ]);
    expect(segments.map((s) => [s.chunkType, s.repeatedChars])).toEqual([
      ['text', 0],
      ['table', 0],
      ['text', 0],
    ]);
    expect(readAloud(segments)).not.toContain('[Section:');
    expect(segments[1]?.content).toBe(
      '| Plan | Fee |\n| --- | --- |\n| Basic | 10 |'
    );
  });

  it('repairs an HTML table that was stored across several passages', () => {
    const rows = Array.from(
      { length: 90 },
      (_, i) => `    <tr>\n      <td>Item ${i}</td>\n      <td>${i * 3} days</td>\n    </tr>`
    );
    const table = `<table>\n  <thead>\n    <tr>\n      <th>Item</th>\n      <th>Wait</th>\n    </tr>\n  </thead>\n  <tbody>\n${rows.join('\n')}\n  </tbody>\n</table>`;
    const segments = rebuild([
      { pageNumber: 1, markdown: `# Waiting periods\n\nIntro.\n\n${table}\n\nEnd.` },
    ]);
    expect(segments.length).toBeGreaterThan(3);
    const text = readAloud(segments);
    expect(text).not.toContain('<t');
    for (let i = 0; i < 90; i++) {
      expect(text.split(`| Item ${i} | ${i * 3} days |`)).toHaveLength(2);
    }
    for (const segment of segments.filter((s) => s.content.includes('|'))) {
      expect(segment.content).toContain('| Item | Wait |');
    }
  });

  it('lists only headings that begin at each passage', () => {
    const segments = rebuild([
      { pageNumber: 1, markdown: 'Cover note.\n\n# A\n\nOne.\n\n## B\n\nTwo.' },
      { pageNumber: 2, markdown: 'Three.\n\n## C\n\nFour.' },
    ]);
    expect(segments.map((s) => s.headings.map((h) => h.text))).toEqual([
      [],
      ['A'],
      ['B'],
      [],
      ['C'],
    ]);
  });
});

describe('page list', () => {
  const row = (chunkIndex: number, pageNumber: number, sectionPath: string) => ({
    chunkIndex,
    pageNumber,
    sectionPath,
    opening: `[Section: ${sectionPath}]\n<table> <tr><td>Opening ${chunkIndex}</td>`,
    closing: '',
  });

  it('hints at each page without headings repeated on most pages', () => {
    const pages = toPages(
      [
        row(0, 1, 'Acme'),
        row(1, 2, 'Acme'),
        row(2, 2, 'Acme > Preamble'),
        row(3, 3, 'Acme'),
        row(4, 3, 'Acme > Exclusions'),
        row(5, 5, 'Acme'),
      ],
      'Policy'
    );
    expect(pages).toEqual([
      { pageNumber: 1, preview: 'Opening 0', firstIndex: 0, lastIndex: 0 },
      { pageNumber: 2, preview: 'Preamble', firstIndex: 1, lastIndex: 2 },
      { pageNumber: 3, preview: 'Exclusions', firstIndex: 3, lastIndex: 4 },
      { pageNumber: 5, preview: 'Opening 5', firstIndex: 5, lastIndex: 5 },
    ]);
  });

  it('does not hint at text repeated from the page before', () => {
    const { chunks } = chunkParsedPages(
      [
        { pageNumber: 1, markdown: sentences(100, 140).join(' ') },
        { pageNumber: 2, markdown: sentences(500, 540).join(' ') },
      ],
      'Handbook'
    );
    const pages = toPages(
      chunks.map((chunk) => ({
        ...chunk,
        opening: chunk.content.slice(0, 600),
        closing: chunk.content.slice(-300),
      })),
      'Handbook'
    );
    expect(pages[1]?.preview).toMatch(/^Clause 500 /);
  });
});
