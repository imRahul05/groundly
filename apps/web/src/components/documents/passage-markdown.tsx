'use client';

import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';

function isSafeHttpUrl(href: string | undefined): href is string {
  if (!href) return false;
  try {
    const parsed = new URL(href);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

const COMPONENTS: Components = {
  a: ({ href, children }) => {
    if (!isSafeHttpUrl(href)) {
      return <span>{children}</span>;
    }
    return (
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className="text-foreground underline underline-offset-4 hover:opacity-80"
      >
        {children}
      </a>
    );
  },
  table: ({ children }) => (
    <div className="my-3 overflow-x-auto rounded-lg border border-border/70">
      <table className="w-full border-collapse text-xs">
        {children}
      </table>
    </div>
  ),
  th: ({ children }) => (
    <th className="border border-border/70 bg-muted/60 px-2.5 py-1.5 text-left font-semibold">
      {children}
    </th>
  ),
  td: ({ children }) => (
    <td className="border border-border/70 px-2.5 py-1.5">
      {children}
    </td>
  ),
  ul: ({ children }) => (
    <ul className="my-2.5 list-disc space-y-1.5 pl-5">
      {children}
    </ul>
  ),
  ol: ({ children, start }) => (
    // Keep the document's own numbering, such as a page that starts at 4.
    <ol start={start} className="my-2.5 list-decimal space-y-1.5 pl-5">
      {children}
    </ol>
  ),
  strong: ({ children }) => (
    <strong className="font-semibold text-foreground">
      {children}
    </strong>
  ),
  p: ({ children }) => (
    <p className="mb-3 last:mb-0 whitespace-pre-wrap">
      {children}
    </p>
  ),
};

/** Document text as safe Markdown: no raw HTML, no images, http(s) links only. */
export function PassageMarkdown({ text }: { text: string }) {
  return (
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      disallowedElements={['img']}
      unwrapDisallowed
      components={COMPONENTS}
    >
      {text}
    </ReactMarkdown>
  );
}
