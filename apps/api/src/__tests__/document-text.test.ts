import { describe, expect, it } from 'vitest';
import { chunkParsedPages } from '../services/chunker.js';
import { toTextSegments } from '../services/document-text.js';

function rebuild(pages: { pageNumber: number; markdown: string }[]) {
  const { chunks } = chunkParsedPages(pages, 'Handbook');
  return toTextSegments(
    chunks.map((chunk) => ({ ...chunk, id: `chunk-${chunk.chunkIndex}` }))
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
});
