const HTML_NAMED_ENTITIES: Record<string, string> = {
  nbsp: ' ',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  ndash: '–',
  mdash: '—',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  hellip: '…',
  bull: '•',
  copy: '©',
  reg: '®',
  trade: '™',
  euro: '€',
  pound: '£',
  yen: '¥',
};

export function decodeHtmlEntities(input: string): string {
  return input.replace(
    /&(?:#x([0-9a-fA-F]+)|#(\d+)|([a-zA-Z]+));/g,
    (match, hex: string | undefined, dec: string | undefined, named: string | undefined) => {
      if (hex !== undefined) {
        const codePoint = Number.parseInt(hex, 16);
        return Number.isFinite(codePoint) && codePoint > 0 && codePoint <= 0x10ffff
          ? String.fromCodePoint(codePoint)
          : match;
      }
      if (dec !== undefined) {
        const codePoint = Number.parseInt(dec, 10);
        return Number.isFinite(codePoint) && codePoint > 0 && codePoint <= 0x10ffff
          ? String.fromCodePoint(codePoint)
          : match;
      }
      if (named !== undefined) {
        return HTML_NAMED_ENTITIES[named.toLowerCase()] ?? match;
      }
      return match;
    }
  );
}

/**
 * Parsers return tables with merged cells as HTML. Search, the chunker and the
 * reader all work with Markdown tables, so they are converted here.
 */

interface HtmlCell {
  text: string;
  columns: number;
  rows: number;
}

interface HtmlRow {
  cells: HtmlCell[];
  isHeader: boolean;
}

/** Guards against absurd sizes in a broken or hostile file. */
const MAX_SPAN = 100;

const SUPERSCRIPTS: Record<string, string> = {
  '0': '⁰',
  '1': '¹',
  '2': '²',
  '3': '³',
  '4': '⁴',
  '5': '⁵',
  '6': '⁶',
  '7': '⁷',
  '8': '⁸',
  '9': '⁹',
  '+': '⁺',
  '-': '⁻',
};

/** Without this, "10<sup>6</sup>" would read as "106". */
function convertSuperscripts(html: string): string {
  return html.replace(/<sup>\s*([\d+-]+)\s*<\/sup>/gi, (_, digits: string) =>
    [...digits].map((char) => SUPERSCRIPTS[char] ?? char).join('')
  );
}

function cleanCellText(cellHtml: string): string {
  const stripped = convertSuperscripts(cellHtml)
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/p>\s*<p[^>]*>/gi, ' ')
    .replace(/<\/li>\s*<li[^>]*>/gi, '; ')
    .replace(/<\/?[a-z][^>]*>/gi, '');
  return decodeHtmlEntities(stripped)
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\|/g, '\\|');
}

function readSpan(attributes: string, name: 'colspan' | 'rowspan'): number {
  const match = new RegExp(`${name}\\s*=\\s*["']?(\\d+)`, 'i').exec(attributes);
  const span = Number.parseInt(match?.[1] ?? '1', 10);
  return Math.min(Math.max(span, 1), MAX_SPAN);
}

function parseRows(tableHtml: string): HtmlRow[] {
  const headEnd = tableHtml.search(/<\/thead>/i);
  return [...tableHtml.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)].map((row) => ({
    isHeader: row.index < headEnd,
    cells: [
      ...(row[1] ?? '').matchAll(/<t[hd]\b([^>]*)>([\s\S]*?)<\/t[hd]>/gi),
    ].map((cell) => ({
      text: cleanCellText(cell[2] ?? ''),
      columns: readSpan(cell[1] ?? '', 'colspan'),
      rows: readSpan(cell[1] ?? '', 'rowspan'),
    })),
  }));
}

/**
 * Places cells on a grid. A value merged across rows is repeated in each row,
 * so every row can be understood alone. One merged across columns is repeated
 * only in headers, where it names each column.
 */
function layOutRows(rows: readonly HtmlRow[]): string[][] {
  const grid: string[][] = rows.map(() => []);
  rows.forEach((row, r) => {
    const line = grid[r] ?? [];
    let column = 0;
    for (const cell of row.cells) {
      while (line[column] !== undefined) column++;
      for (let c = 0; c < cell.columns; c++) {
        const text = c === 0 || row.isHeader ? cell.text : '';
        for (let below = 0; below < cell.rows; below++) {
          const target = grid[r + below];
          if (target) target[column + c] = text;
        }
      }
      column += cell.columns;
    }
  });
  return grid;
}

function joinHeaderRows(rows: readonly string[][], columns: number): string[] {
  return Array.from({ length: columns }, (_, c) =>
    [...new Set(rows.map((row) => row[c] ?? ''))]
      .filter((text) => text.length > 0)
      .join(' ')
  );
}

/**
 * One HTML table as a Markdown table, or "" when it holds no text. With
 * `skipRows`, leaves out that many rows from the top but keeps the header.
 */
export function htmlTableToMarkdown(tableHtml: string, skipRows = 0): string {
  const rows = parseRows(tableHtml);
  const grid = layOutRows(rows);
  const columns = Math.max(0, ...grid.map((line) => line.length));
  if (!grid.some((line) => line.some((text) => text?.length > 0))) {
    return '';
  }

  const headerCount = Math.max(
    1,
    rows.filter((row) => row.isHeader).length
  );
  const format = (line: readonly (string | undefined)[]): string =>
    `| ${Array.from({ length: columns }, (_, c) => line[c] ?? '').join(' | ')} |`;

  const body = grid
    .slice(Math.max(headerCount, skipRows))
    .filter((line) => line.some((text) => text?.length > 0));
  if (skipRows > 0 && body.length === 0) {
    return '';
  }

  return [
    format(joinHeaderRows(grid.slice(0, headerCount), columns)),
    format(Array.from({ length: columns }, () => '---')),
    ...body.map(format),
  ].join('\n');
}

/** Formatting tags that parsers leave in running text. */
function cleanInlineTags(text: string): string {
  return convertSuperscripts(text)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/?(?:u|b|i|em|strong|sup|sub|span|mark|ins)(?:\s[^>]*)?>/gi, '');
}

/** Markdown with every HTML table and stray formatting tag converted. */
export function htmlToReadableMarkdown(markdown: string): string {
  return markdown
    .split(/(<table\b[^>]*>[\s\S]*?<\/table>)/gi)
    .map((part) =>
      /^<table\b/i.test(part)
        ? `\n\n${htmlTableToMarkdown(part)}\n\n`
        : cleanInlineTags(part)
    )
    .join('');
}

const TABLE_END = '</table>';
const ROW_END = '</tr>';

/**
 * Passages stored before tables were converted can hold a piece of an HTML
 * table. Reading them in order, this turns each piece back into whole rows
 * under the table's own header; a row cut in half moves to the next piece.
 * The table is laid out from its start each time, because a cell merged across
 * rows also decides the columns of rows in later pieces.
 */
export class HtmlTableStitcher {
  /** Table read so far, up to its last whole row; null outside a table. */
  private table: string | null = null;
  private unfinishedRow = '';

  /** `isLast` means no following passage continues this text. */
  next(text: string, isLast: boolean): string {
    const output: string[] = [];
    let rest = text;

    if (this.table === null && /<\/t[dhr]>/i.test(text.split(/<table\b/i)[0] ?? '')) {
      // Reading began in the middle of a table, so its header is unknown.
      this.table = '<table>';
    }

    while (rest.length > 0) {
      if (this.table === null) {
        const start = rest.search(/<table\b/i);
        output.push(
          htmlToReadableMarkdown(start === -1 ? rest : rest.slice(0, start))
        );
        if (start === -1) break;
        this.table = '';
        rest = rest.slice(start);
      }

      const shownRows = parseRows(this.table).length;
      const end = rest.toLowerCase().indexOf(TABLE_END);
      const isClosed = end !== -1 || isLast;
      const piece: string =
        this.table +
        this.unfinishedRow +
        ' ' +
        (end === -1 ? rest : rest.slice(0, end));
      rest = end === -1 ? '' : rest.slice(end + TABLE_END.length);

      const rowsEnd = piece.toLowerCase().lastIndexOf(ROW_END);
      const cut = rowsEnd === -1 ? 0 : rowsEnd + ROW_END.length;
      // A table that never ends still shows its last, unfinished row.
      const whole = end === -1 && isLast ? `${piece}</td>${ROW_END}` : piece;
      output.push(htmlTableToMarkdown(whole, shownRows));

      this.table = isClosed ? null : piece.slice(0, cut);
      this.unfinishedRow = isClosed ? '' : piece.slice(cut);
    }

    return output
      .map((part) => part.trim())
      .filter((part) => part.length > 0)
      .join('\n\n');
  }
}
