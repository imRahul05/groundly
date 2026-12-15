import { describe, expect, it } from 'vitest';
import { buildChartSpec, parseChartHint, stripChartHints } from '@groundly/shared';

const headers = ['Region', 'ARR_USD', 'New_Logos', 'Churn', 'Top vertical'];
const rows = [
  ['North America [1]', '$4,820,000 [1]', '34', '1.8%', 'FinTech'],
  ['EMEA', '$2,390,000', '19', '2.4%', 'Manufacturing'],
  ['APAC', '$1,640,000', '22', '1.2%', 'Healthcare'],
  ['Global Enterprise Total', '$8,850,000', '75', '2.0%', 'Mixed'],
];

describe('answer charts', () => {
  it('reads values from the table and leaves total rows out', () => {
    const spec = buildChartSpec(
      headers,
      rows,
      parseChartHint('bar | x: Region | y: ARR_USD | skip: Global Enterprise Total')
    );
    expect(spec?.type).toBe('bar');
    expect(spec?.prefix).toBe('$');
    expect(spec?.rows.map((row) => [row.label, row.values.s0])).toEqual([
      ['North America', 4_820_000],
      ['EMEA', 2_390_000],
      ['APAC', 1_640_000],
    ]);
    // Total rows are dropped even when the hint forgets them.
    const forgot = buildChartSpec(headers, rows, parseChartHint('bar | x: Region | y: ARR_USD'));
    expect(forgot?.rows).toHaveLength(3);
  });

  it('never puts different units or scales on one axis', () => {
    const spec = buildChartSpec(
      headers,
      rows,
      parseChartHint('bar | x: Region | y: ARR_USD, New_Logos, Churn')
    );
    expect(spec?.series.map((s) => s.label)).toEqual(['ARR USD']);
  });

  it('refuses unknown columns, text columns and malformed hints', () => {
    expect(buildChartSpec(headers, rows, parseChartHint('bar | x: Region | y: Profit'))).toBeNull();
    expect(buildChartSpec(headers, rows, parseChartHint('bar | x: Region | y: Top vertical'))).toBeNull();
    expect(parseChartHint('pie | x: Region | y: ARR_USD')).toBeNull();
    expect(parseChartHint('bar | x: Region')).toBeNull();
    expect(parseChartHint('')).toBeNull();
  });

  it('offers a chart without a hint only for clean numeric tables', () => {
    expect(buildChartSpec(headers, rows, null)?.series[0]?.label).toBe('ARR USD');
    expect(
      buildChartSpec(
        ['Uptime', 'Credit'],
        [['99.0%', '10%'], ['98.0%', '25%'], ['95.0%', '50%']],
        null
      )
    ).toBeNull();
    expect(
      buildChartSpec(
        ['Term', 'Value'],
        [['Fee', '$144,000'], ['Notice', '60 days'], ['Uptime', '99.95%']],
        null
      )
    ).toBeNull();
    expect(buildChartSpec(['Plan', 'Fee'], [['A', '$1'], ['B', '$2']], null)).toBeNull();
  });

  it('keeps gaps, negatives and scaled values correct', () => {
    const spec = buildChartSpec(
      ['Month', 'Net'],
      [['Jan', '$1.2M'], ['Feb', 'N/A'], ['Mar', '-$300K'], ['Apr', '$2M']],
      parseChartHint('line | x: Month | y: Net')
    );
    expect(spec?.rows.map((row) => row.values.s0)).toEqual([1_200_000, null, -300_000, 2_000_000]);
  });

  it('falls back to bars when a stack would mislead', () => {
    const type = (hint: string) =>
      buildChartSpec(
        ['Quarter', 'New', 'Lost'],
        [['Q1', '10', '4'], ['Q2', '12', '5'], ['Q3', '9', '6']],
        parseChartHint(hint)
      )?.type;
    expect(type('stacked | x: Quarter | y: New, Lost')).toBe('stacked');
    expect(type('stacked | x: Quarter | y: New')).toBe('bar');
  });

  it('strips hints from copied text, including an unfinished one', () => {
    const table = '| A | B |\n| - | - |\n| x | 1 |';
    expect(stripChartHints(`${table}\n\n\`\`\`chart\nbar | x: A | y: B\n\`\`\`\n\nDone [1].`)).toBe(
      `${table}\n\n\nDone [1].`
    );
    expect(stripChartHints(`${table}\n\`\`\`chart\nbar | x:`)).toBe(table);
    expect(stripChartHints('```js\nchart\n```')).toBe('```js\nchart\n```');
  });
});
