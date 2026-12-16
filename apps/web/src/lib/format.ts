export interface ReasoningStep {
  id: string;
  title: string;
  body: string;
}

/**
 * Dynamically formats a duration in milliseconds into human-readable units:
 * - < 1000ms -> "420 ms"
 * - 1s .. < 60s -> "1.5 s", "30.4 s", "2 s"
 * - >= 60s -> "1m 12s", "2m"
 */
export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) {
    return '0 ms';
  }
  if (ms < 1000) {
    return `${Math.round(ms)} ms`;
  }
  if (ms < 60_000) {
    const seconds = Number((ms / 1000).toFixed(1));
    return `${seconds} s`;
  }
  const totalSeconds = Math.round(ms / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const remainingSeconds = totalSeconds % 60;
  return remainingSeconds === 0
    ? `${minutes}m`
    : `${minutes}m ${remainingSeconds}s`;
}

/** Formats small prices with enough digits to compare: "$0.0046", "$1.20". */
export function formatUsd(value: number): string {
  if (value > 0 && value < 0.0001) {
    return '<$0.0001';
  }
  return `$${value.toFixed(value > 0 && value < 0.1 ? 4 : 2)}`;
}

/**
 * Strips inline markdown syntax (**bold**, __bold__, *italic*, `code`, links, heading hashes)
 * for plain-text metadata displays like section breadcrumbs and compact hover excerpts.
 */
export function stripMarkdownInline(input: string): string {
  return input
    .replace(/\[([^\]]+)\]\((?:[^)]+)\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/(^|[\s(])\*([^*\n]+)\*(?=$|[\s).,;:!?])/g, '$1$2')
    .replace(/(^|[\s(])_([^_\n]+)_(?=$|[\s).,;:!?])/g, '$1$2')
    .replace(/^\s*#{1,6}\s+/gm, '')
    .replace(/\*\*/g, '')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

/**
 * Cleans a document section breadcrumb path (e.g. "**Company** > **Policy**" -> "Company › Policy").
 */
export function cleanSectionPath(sectionPath: string): string {
  const parts = sectionPath
    .split(/\s*>\s*/)
    .map((segment) => stripMarkdownInline(segment))
    .filter((segment) => segment.length > 0);
  if (parts.length === 0) {
    return stripMarkdownInline(sectionPath) || 'Document';
  }
  return parts.join(' › ');
}

/**
 * Removes the synthetic `[Section: ...]` prefix prepended during chunking,
 * preserving the underlying markdown body for full passage rendering.
 */
export function stripLeadingSectionHeader(text: string): string {
  return text.replace(/^\s*\[Section:[^\]]*\]\s*/i, '').trim();
}

/**
 * Formats a compact citation hover excerpt: strips the redundant `[Section: ...]` prefix
 * and removes raw markdown markers so no `**` asterisks leak into plain previews.
 */
export function cleanPassageExcerpt(excerpt: string): string {
  // Older passages can hold HTML tables, cut anywhere by the excerpt's length.
  const withoutSection = stripLeadingSectionHeader(excerpt)
    .replace(/<\/?(?:table|thead|tbody|tr|t[hd]|br|u|b|sup)\b[^>]*(?:>|$)/gi, ' ')
    .replace(/&#x26;|&amp;/gi, '&');
  return stripMarkdownInline(withoutSection).replace(/\s*\n+\s*/g, ' ');
}

/**
 * Extracts a standalone step heading line from Gemini / reasoning model output,
 * such as `**Analyzing pre-existing disease waiting periods**` or `### Evaluating rules`.
 */
function extractReasoningHeading(line: string): string | null {
  const trimmed = line.trim();
  if (!trimmed) return null;

  const boldLineMatch = /^\*\*(.+?)\*\*[:.]?$/.exec(trimmed);
  if (boldLineMatch?.[1]) {
    const inner = boldLineMatch[1].trim();
    // Avoid mistaking a paragraph with two bold spans ("**A** and **B**") for a heading
    if (!inner.includes('**') && inner.length <= 160) {
      return stripMarkdownInline(inner);
    }
  }

  const mdHeadingMatch = /^#{1,4}\s+(.+)$/.exec(trimmed);
  if (mdHeadingMatch?.[1]) {
    return stripMarkdownInline(mdHeadingMatch[1]);
  }

  return null;
}

/**
 * Splits model chain-of-thought text into structured timeline steps.
 * Preserves markdown inside each step body so ReactMarkdown renders rich formatting cleanly.
 */
export function parseReasoningSteps(reasoning: string): ReasoningStep[] {
  const normalized = reasoning.replace(/\r\n/g, '\n').trim();
  if (!normalized) {
    return [];
  }

  const lines = normalized.split('\n');
  const steps: ReasoningStep[] = [];
  let currentTitle = '';
  let bodyLines: string[] = [];

  const flush = (): void => {
    const body = bodyLines.join('\n').trim();
    if (currentTitle.length > 0 || body.length > 0) {
      steps.push({
        id: `step-${steps.length + 1}`,
        title: currentTitle,
        body,
      });
    }
    currentTitle = '';
    bodyLines = [];
  };

  for (const line of lines) {
    const heading = extractReasoningHeading(line);
    if (heading) {
      if (currentTitle.length > 0 || bodyLines.some((l) => l.trim().length > 0)) {
        flush();
      }
      currentTitle = heading;
    } else {
      bodyLines.push(line);
    }
  }
  flush();

  return steps;
}
