/** Lower-cases and removes what formatting adds: markdown marks, commas, spacing. */
export function normaliseForQuote(text: string): string {
  return text
    .toLowerCase()
    .replace(/[*_`#>|]+/g, ' ')
    .replace(/,/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The quote must be words the passage really contains. */
export function quoteAppearsIn(quote: string, passage: string): boolean {
  const wanted = normaliseForQuote(quote);
  return wanted.length > 0 && normaliseForQuote(passage).includes(wanted);
}
