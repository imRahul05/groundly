/**
 * Turns a Markdown table from an answer into chart data.
 *
 * The model never sends chart data. It may add a one-line hint under a table
 * naming the columns to draw, and every value is read from that table, so a
 * chart cannot disagree with the cited figures beside it.
 */

export const CHART_FENCE_LANGUAGE = 'chart';

export const CHART_TYPES = {
  BAR: 'bar',
  LINE: 'line',
  STACKED: 'stacked',
} as const;

export type ChartType = (typeof CHART_TYPES)[keyof typeof CHART_TYPES];

export interface ChartHint {
  type: ChartType;
  x: string | null;
  y: string[];
  skip: string[];
}

export interface ChartSeries {
  /** Safe generated key; document text never becomes a CSS or object key. */
  key: string;
  label: string;
}

export interface ChartRow {
  label: string;
  values: Record<string, number | null>;
}

export interface ChartSpec {
  type: ChartType;
  xLabel: string;
  series: ChartSeries[];
  rows: ChartRow[];
  prefix: string;
  suffix: string;
}

/** More series than this are hard to tell apart, so the table stays a table. */
const MAX_SERIES = 4;
const MIN_ROWS = 3;
const MAX_BAR_ROWS = 20;
const MAX_LINE_ROWS = 60;
/** Beyond this ratio the smaller series would be a flat line. */
const MAX_SERIES_RATIO = 50;

const TOTAL_ROW_RE =
  /^(?:(?:grand|sub|overall)[\s-]*)?(?:total|average)\b|\b(?:total|average)$|^overall$/i;
const IDENTIFIER_COLUMN_RE =
  /^(?:#|no\.?|id|year|rank|version|section|clause|article|page|step)$/i;
const CHART_FENCE_RE = /(?:^|\n)[ \t]*```chart\b[^\n]*(?:\n[\s\S]*?(?:```|$)|$)/g;

interface ParsedCell {
  value: number;
  prefix: string;
  suffix: string;
}

const SCALES: Record<string, number> = { k: 1e3, m: 1e6, b: 1e9 };

function cleanCell(cell: string): string {
  return cell
    .replace(/\[\d+(?:\s*,\s*\d+)*\]/g, '')
    .replace(/[*`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Reads "$4,820,000", "1.8%", "12 days" or "3.2M"; null when not one number. */
function parseCell(cell: string): ParsedCell | null {
  const match =
    /^([-−–]?)\s*([$€£₹¥]?)\s*([-−–]?)(\d{1,3}(?:,\d{2,3})+(?:\.\d+)?|\d+(?:\.\d+)?)\s*([KMBkmb](?![A-Za-z]))?\s*(%|[A-Za-z]+(?: [A-Za-z]+)?)?$/.exec(
      cleanCell(cell)
    );
  if (!match) return null;
  const isNegative = Boolean(match[1] || match[3]);
  const scale = SCALES[(match[5] ?? '').toLowerCase()] ?? 1;
  const value = Number((match[4] ?? '').replace(/,/g, '')) * scale;
  return {
    value: isNegative ? -value : value,
    prefix: match[2] ?? '',
    suffix: match[6] ?? '',
  };
}

/** Column name as a reader would write it: "New_Logos" becomes "New Logos". */
function cleanHeader(header: string): string {
  return cleanCell(header.replace(/_/g, ' '));
}

function isBlankCell(cell: string): boolean {
  return /^(?:|[-–—]|n\/?a|none|null)$/i.test(cleanCell(cell));
}

function normalizeName(name: string): string {
  return cleanCell(name)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

function findColumn(headers: string[], name: string): number {
  const wanted = normalizeName(name);
  if (!wanted) return -1;
  const normalized = headers.map(normalizeName);
  const exact = normalized.indexOf(wanted);
  if (exact >= 0) return exact;
  // "ARR" for "ARR (USD)". Only when it can mean a single column.
  const partial = normalized.flatMap((header, index) =>
    header.length > 0 && (header.includes(wanted) || wanted.includes(header))
      ? [index]
      : []
  );
  return partial.length === 1 ? (partial[0] ?? -1) : -1;
}

interface NumericColumn {
  index: number;
  label: string;
  prefix: string;
  suffix: string;
  values: (number | null)[];
  max: number;
}

function readNumericColumn(
  headers: string[],
  rows: string[][],
  index: number
): NumericColumn | null {
  const cells = rows.map((row) => row[index] ?? '');
  const parsed = cells.map(parseCell);
  const isReadable = cells.every((cell, i) => parsed[i] || isBlankCell(cell));
  const found = parsed.filter((cell) => cell !== null);
  const first = found[0];
  if (!isReadable || !first || found.length < MIN_ROWS) return null;

  const normalizeUnit = (unit: string): string =>
    unit.toLowerCase().replace(/s$/, '');
  const hasOneUnit = found.every(
    (cell) =>
      cell.prefix === first.prefix &&
      normalizeUnit(cell.suffix) === normalizeUnit(first.suffix)
  );
  if (!hasOneUnit) return null;

  return {
    index,
    label: cleanHeader(headers[index] ?? ''),
    prefix: first.prefix,
    suffix: first.suffix,
    values: parsed.map((cell) => cell?.value ?? null),
    max: Math.max(...found.map((cell) => Math.abs(cell.value))),
  };
}

/** Keeps the columns that can share one axis with the first. */
function keepComparable(columns: NumericColumn[]): NumericColumn[] {
  const first = columns[0];
  if (!first) return [];
  return columns.filter((column) => {
    const ratio =
      Math.max(column.max, first.max) / Math.max(Math.min(column.max, first.max), 1e-9);
    return (
      column.prefix === first.prefix &&
      column.suffix === first.suffix &&
      ratio <= MAX_SERIES_RATIO
    );
  });
}

/** Parses "bar | x: Region | y: ARR, NRR | skip: Total"; null when invalid. */
export function parseChartHint(source: string): ChartHint | null {
  const [head = '', ...fields] = source
    .trim()
    .replace(/\n+/g, ' | ')
    .split('|')
    .map((field) => field.trim());
  const type = Object.values(CHART_TYPES).find(
    (candidate) => candidate === head.toLowerCase()
  );
  if (!type) return null;

  const read = (name: string): string =>
    fields
      .find((field) => field.toLowerCase().startsWith(`${name}:`))
      ?.slice(name.length + 1)
      .trim() ?? '';
  const toList = (value: string): string[] =>
    value
      .split(',')
      .map((item) => item.trim())
      .filter((item) => item.length > 0);

  const y = toList(read('y'));
  return y.length > 0
    ? { type, x: read('x') || null, y, skip: toList(read('skip')) }
    : null;
}

/**
 * Builds a chart from a table, or returns null when it would mislead: text
 * cells, mixed units, too few or too many rows. Without a hint it looks for
 * one clean numeric column, so readers can still ask for a chart.
 */
export function buildChartSpec(
  headers: string[],
  rows: string[][],
  hint: ChartHint | null
): ChartSpec | null {
  const xIndex = hint?.x ? findColumn(headers, hint.x) : 0;
  if (xIndex < 0 || headers.length < 2) return null;

  const skipped = new Set((hint?.skip ?? []).map(normalizeName));
  const keptRows = rows.filter((row) => {
    const label = cleanCell(row[xIndex] ?? '');
    return (
      label.length > 0 &&
      !skipped.has(normalizeName(label)) &&
      !TOTAL_ROW_RE.test(label)
    );
  });
  const labels = keptRows.map((row) => cleanCell(row[xIndex] ?? ''));
  if (keptRows.length < MIN_ROWS || new Set(labels).size !== labels.length) {
    return null;
  }

  let columns: NumericColumn[];
  if (hint) {
    const indices = Array.from(
      new Set(hint.y.map((name) => findColumn(headers, name)))
    );
    const named = indices.map((index) =>
      index >= 0 && index !== xIndex
        ? readNumericColumn(headers, keptRows, index)
        : null
    );
    // A column the model named but got wrong means the hint is unreliable.
    if (named.some((column) => column === null)) return null;
    columns = keepComparable(named.filter((column) => column !== null));
  } else {
    // Labels that are themselves figures usually mean a lookup table.
    if (labels.every((label) => parseCell(label) !== null)) return null;
    const firstNumeric = headers
      .map((header, index) =>
        index === xIndex || IDENTIFIER_COLUMN_RE.test(cleanCell(header))
          ? null
          : readNumericColumn(headers, keptRows, index)
      )
      .find((column) => column !== null);
    columns = firstNumeric ? [firstNumeric] : [];
  }
  if (columns.length === 0 || columns.length > MAX_SERIES) return null;

  const hasNegative = columns.some((column) =>
    column.values.some((value) => value !== null && value < 0)
  );
  const wanted = hint?.type ?? CHART_TYPES.BAR;
  // A stack needs several positive parts; otherwise plain bars say it better.
  const type =
    wanted === CHART_TYPES.STACKED && (columns.length < 2 || hasNegative)
      ? CHART_TYPES.BAR
      : wanted;
  const maxRows = type === CHART_TYPES.LINE ? MAX_LINE_ROWS : MAX_BAR_ROWS;
  if (keptRows.length > maxRows) return null;

  const series = columns.map((column, index) => ({
    key: `s${index}`,
    label: column.label,
  }));
  return {
    type,
    xLabel: cleanHeader(headers[xIndex] ?? ''),
    series,
    rows: labels.map((label, rowIndex) => ({
      label,
      values: Object.fromEntries(
        columns.map((column, index) => [
          `s${index}`,
          column.values[rowIndex] ?? null,
        ])
      ),
    })),
    prefix: columns[0]?.prefix ?? '',
    suffix: columns[0]?.suffix ?? '',
  };
}

/** Removes chart hints from answer text that is copied or fact-checked. */
export function stripChartHints(text: string): string {
  return text.replace(CHART_FENCE_RE, '').trimEnd();
}
