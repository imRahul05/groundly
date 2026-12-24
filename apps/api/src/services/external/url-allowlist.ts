/**
 * The links one turn may open.
 *
 * Text in a document or web page can ask the model to open an address with
 * private text in it, which would hand that text to whoever runs the site. So
 * a link must come from the user or from web search, and it is opened exactly
 * as it was given there, never as the model rewrote it.
 */
export class UrlAllowlist {
  private readonly urls = new Map<string, string>();

  constructor(urls: Iterable<string> = []) {
    this.add(urls);
  }

  add(urls: Iterable<string>): void {
    for (const url of urls) {
      const key = toKey(url);
      if (key && !this.urls.has(key)) {
        this.urls.set(key, url);
      }
    }
  }

  /** The allowed link the model means, or null when nobody offered it. */
  resolve(url: string): string | null {
    const key = toKey(url);
    return key ? (this.urls.get(key) ?? null) : null;
  }
}

/** Ignores only what cannot carry data: the fragment and a trailing slash. */
function toKey(rawUrl: string): string | null {
  try {
    const { origin, pathname, search } = new URL(rawUrl);
    return `${origin}${pathname.replace(/\/+$/, '')}${search}`;
  } catch {
    return null;
  }
}
