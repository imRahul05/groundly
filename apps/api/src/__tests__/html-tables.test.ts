import { describe, expect, it } from 'vitest';
import {
  HtmlTableStitcher,
  htmlTableToMarkdown,
  htmlToReadableMarkdown,
} from '../services/html-tables.js';

const COVER_TABLE = `<table>
  <thead>
    <tr><th rowspan="2">Plan</th><th colspan="2">Sum insured</th></tr>
    <tr><th>Single</th><th>Family</th></tr>
  </thead>
  <tbody>
    <tr><td rowspan="3">Gold</td><td>10</td><td>20 &#x26; up</td></tr>
    <tr><td>11</td><td>21</td></tr>
    <tr><td>12</td><td>22</td></tr>
    <tr><td colspan="3">Terms apply</td></tr>
  </tbody>
</table>`;

const COVER_ROWS = [
  '| Gold | 10 | 20 & up |',
  '| Gold | 11 | 21 |',
  '| Gold | 12 | 22 |',
  '| Terms apply |  |  |',
];
const COVER_HEADER = [
  '| Plan | Sum insured Single | Sum insured Family |',
  '| --- | --- | --- |',
];

describe('HTML tables from the parser', () => {
  it('keeps values under the right heading when cells are merged', () => {
    expect(htmlTableToMarkdown(COVER_TABLE).split('\n')).toEqual([
      ...COVER_HEADER,
      ...COVER_ROWS,
    ]);
  });

  it('converts tables and tags inside text, and nothing else', () => {
    const text = htmlToReadableMarkdown(
      `Area is 10<sup>6</sup> m, <u>if a < b</u>.\n${COVER_TABLE}\nAfter`
    );
    expect(text).toContain('Area is 10⁶ m, if a < b.');
    expect(text).toContain('\n\n| Plan |');
    expect(text.trim().endsWith('After')).toBe(true);
    expect(text).not.toMatch(/<\/?(table|tr|td|u|sup)/);
  });

  it('rebuilds a table cut at any place, showing each row once', () => {
    const source = `Before\n${COVER_TABLE}\nAfter`;
    for (let cut = 1; cut < source.length; cut++) {
      // The chunker cuts only at white space.
      if (!/\s/.test(source[cut] ?? '')) continue;
      const stitcher = new HtmlTableStitcher();
      const pieces = [
        stitcher.next(source.slice(0, cut), false),
        stitcher.next(source.slice(cut), true),
      ];
      const lines = pieces.join('\n').split('\n');
      expect(lines.filter((line) => COVER_ROWS.includes(line))).toEqual(
        COVER_ROWS
      );
      expect(lines[0]).toBe('Before');
      expect(lines.at(-1)).toBe('After');
      expect(pieces.join('\n')).not.toMatch(/<\/?t/);
    }
  });

  it('still shows the rows of a table that never ends', () => {
    const stitcher = new HtmlTableStitcher();
    expect(
      stitcher.next('<table><tr><td>Fee</td></tr><tr><td>Ten', true)
    ).toBe('| Fee |\n| --- |\n| Ten |');
  });
});
