import { z } from 'zod';

export const GITHUB_REPO = 'imRahul05/groundly';
export const GITHUB_REPO_URL = `https://github.com/${GITHUB_REPO}`;

export const UPDATE_CATEGORIES = {
  ALL: 'all',
  NEW: 'new',
  IMPROVED: 'improved',
  FIXED: 'fixed',
  PERFORMANCE: 'performance',
  SECURITY: 'security',
} as const;

export type UpdateCategoryFilter =
  (typeof UPDATE_CATEGORIES)[keyof typeof UPDATE_CATEGORIES];

export type UpdateCategory = Exclude<UpdateCategoryFilter, 'all'>;

export interface UpdateEntry {
  id: string;
  date: string;
  category: UpdateCategory;
  title: string;
  body: string;
  prNumbers: number[];
  githubUrl: string;
  source: 'changelog' | 'github';
}

export interface UpdateDayGroup {
  date: string;
  formattedDate: string;
  entries: UpdateEntry[];
}

export interface UpdatesPageResponse {
  days: UpdateDayGroup[];
  totalDays: number;
  totalUpdates: number;
  hasMore: boolean;
  nextOffset: number | null;
}

export const updateEntrySchema = z.object({
  id: z.string(),
  date: z.string(),
  category: z.enum([
    UPDATE_CATEGORIES.NEW,
    UPDATE_CATEGORIES.IMPROVED,
    UPDATE_CATEGORIES.FIXED,
    UPDATE_CATEGORIES.PERFORMANCE,
    UPDATE_CATEGORIES.SECURITY,
  ]),
  title: z.string(),
  body: z.string(),
  prNumbers: z.array(z.number().int().positive()),
  githubUrl: z.string().url(),
  source: z.enum(['changelog', 'github']),
});

export const updateDayGroupSchema = z.object({
  date: z.string(),
  formattedDate: z.string(),
  entries: z.array(updateEntrySchema),
});

export const updatesPageResponseSchema = z.object({
  days: z.array(updateDayGroupSchema),
  totalDays: z.number().int().nonnegative(),
  totalUpdates: z.number().int().nonnegative(),
  hasMore: z.boolean(),
  nextOffset: z.number().int().nonnegative().nullable(),
});

export interface RawGitHubCommit {
  sha: string;
  htmlUrl: string;
  message: string;
  dateIso: string;
}

const DATE_HEADING_RE = /^##\s+(\d{4}-\d{2}-\d{2})\s*$/;
const ENTRY_HEADING_RE =
  /^###\s+(?:\[([A-Za-z]+)\]\s+)?(.+?)\s*$/;
const PR_NUMBERS_RE = /\(#(\d+(?:,\s*#\d+)*)\)\s*$/;
const CONVENTIONAL_PREFIX_RE =
  /^(feat|fix|perf|refactor|security|sec|chore|docs|style|polish)(?:\([^)]+\))?!?:\s*/i;

const MONTH_NAMES = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

export function formatUpdateDate(isoDate: string): string {
  const parts = isoDate.split('-').map((n) => Number(n));
  const [year = 2026, month = 1, day = 1] = parts;
  const monthLabel = MONTH_NAMES[month - 1] ?? 'Jan';
  return `${monthLabel} ${day}, ${year}`;
}

function normalizeCategory(raw: string | undefined): UpdateCategory {
  const lower = (raw ?? '').trim().toLowerCase();
  if (lower === 'new' || lower === 'feat' || lower === 'added') {
    return UPDATE_CATEGORIES.NEW;
  }
  if (lower === 'fixed' || lower === 'fix' || lower === 'bugfix') {
    return UPDATE_CATEGORIES.FIXED;
  }
  if (lower === 'performance' || lower === 'perf') {
    return UPDATE_CATEGORIES.PERFORMANCE;
  }
  if (lower === 'security' || lower === 'sec') {
    return UPDATE_CATEGORIES.SECURITY;
  }
  return UPDATE_CATEGORIES.IMPROVED;
}

function extractPrNumbers(text: string): {
  cleanTitle: string;
  prNumbers: number[];
} {
  const match = text.match(PR_NUMBERS_RE);
  if (!match?.[1]) {
    return { cleanTitle: text.trim(), prNumbers: [] };
  }
  const prNumbers = match[1]
    .split(',')
    .map((part) => Number(part.replace(/[^0-9]/g, '')))
    .filter((n) => Number.isInteger(n) && n > 0);
  const cleanTitle = text.slice(0, match.index).trim();
  return { cleanTitle, prNumbers };
}

function capitalizeFirst(text: string): string {
  if (!text) return text;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * Parses a date-grouped `CHANGELOG.md` into structured `UpdateDayGroup[]`.
 * Expects `## YYYY-MM-DD` headings and `### [Category] Headline (#12)` entries.
 */
export function parseChangelogMarkdown(
  markdown: string,
  repoUrl: string = GITHUB_REPO_URL
): UpdateDayGroup[] {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  const days = new Map<string, UpdateEntry[]>();
  let currentDate: string | null = null;
  let currentEntry: {
    category: UpdateCategory;
    title: string;
    prNumbers: number[];
    bodyLines: string[];
  } | null = null;

  const flushEntry = () => {
    if (!currentDate || !currentEntry) return;
    const list = days.get(currentDate) ?? [];
    const primaryPr = currentEntry.prNumbers[0];
    const githubUrl = primaryPr
      ? `${repoUrl}/pull/${primaryPr}`
      : `${repoUrl}/commits/main`;
    list.push({
      id: `cl-${currentDate}-${list.length}`,
      date: currentDate,
      category: currentEntry.category,
      title: currentEntry.title,
      body: currentEntry.bodyLines.join(' ').replace(/\s+/g, ' ').trim(),
      prNumbers: currentEntry.prNumbers,
      githubUrl,
      source: 'changelog',
    });
    days.set(currentDate, list);
    currentEntry = null;
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    const dateMatch = line.match(DATE_HEADING_RE);
    if (dateMatch?.[1]) {
      flushEntry();
      currentDate = dateMatch[1];
      continue;
    }

    const entryMatch = line.match(ENTRY_HEADING_RE);
    if (entryMatch && currentDate) {
      flushEntry();
      const category = normalizeCategory(entryMatch[1]);
      const { cleanTitle, prNumbers } = extractPrNumbers(entryMatch[2] ?? '');
      currentEntry = {
        category,
        title: cleanTitle,
        prNumbers,
        bodyLines: [],
      };
      continue;
    }

    if (currentEntry && line.length > 0 && !line.startsWith('#')) {
      currentEntry.bodyLines.push(line.replace(/^[-*]\s+/, ''));
    }
  }

  flushEntry();

  return Array.from(days.entries())
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([date, entries]) => ({
      date,
      formattedDate: formatUpdateDate(date),
      entries,
    }));
}

/**
 * Converts a live GitHub `main` commit into a readable update entry, returning
 * `null` for merge commits or internal housekeeping commits.
 */
export function convertGitHubCommitToEntry(
  commit: RawGitHubCommit,
  repoUrl: string = GITHUB_REPO_URL
): UpdateEntry | null {
  const firstLine = (commit.message.split('\n')[0] ?? '').trim();
  if (
    !firstLine ||
    /^merge\s+(?:pull request|branch|remote-tracking)/i.test(firstLine) ||
    /^chore(?:\(deps\))?:\s*bump/i.test(firstLine)
  ) {
    return null;
  }

  const prefixMatch = firstLine.match(CONVENTIONAL_PREFIX_RE);
  const category = normalizeCategory(prefixMatch?.[1]);
  const withoutPrefix = prefixMatch
    ? firstLine.slice(prefixMatch[0].length).trim()
    : firstLine;
  const { cleanTitle, prNumbers } = extractPrNumbers(withoutPrefix);
  const date = commit.dateIso.slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !cleanTitle) {
    return null;
  }

  const primaryPr = prNumbers[0];
  return {
    id: `gh-${commit.sha.slice(0, 8)}`,
    date,
    category,
    title: capitalizeFirst(cleanTitle),
    body: 'Shipped directly to main.',
    prNumbers,
    githubUrl: primaryPr ? `${repoUrl}/pull/${primaryPr}` : commit.htmlUrl,
    source: 'github',
  };
}

/**
 * Merges curated `CHANGELOG.md` groups with newer live GitHub commits
 * (deduplicating by PR number or normalized title), filters by category, and
 * paginates by date group for progressive loading.
 */
export function mergeAndPaginateUpdates(params: {
  changelogDays: readonly UpdateDayGroup[];
  commitEntries: readonly UpdateEntry[];
  category?: UpdateCategoryFilter;
  offset?: number;
  limit?: number;
}): UpdatesPageResponse {
  const category = params.category ?? UPDATE_CATEGORIES.ALL;
  const offset = Math.max(0, params.offset ?? 0);
  const limit = Math.max(1, Math.min(20, params.limit ?? 4));

  const seenPrs = new Set<number>();
  const seenTitles = new Set<string>();
  const byDate = new Map<string, UpdateEntry[]>();

  const pushEntry = (entry: UpdateEntry) => {
    const titleKey = entry.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    const hasSeenPr =
      entry.prNumbers.length > 0 &&
      entry.prNumbers.some((pr) => seenPrs.has(pr));
    if (hasSeenPr || seenTitles.has(titleKey)) {
      return;
    }
    for (const pr of entry.prNumbers) {
      seenPrs.add(pr);
    }
    seenTitles.add(titleKey);
    const list = byDate.get(entry.date) ?? [];
    list.push(entry);
    byDate.set(entry.date, list);
  };

  // Curated changelog entries take precedence over raw commit messages.
  for (const day of params.changelogDays) {
    for (const entry of day.entries) {
      pushEntry(entry);
    }
  }
  for (const entry of params.commitEntries) {
    pushEntry(entry);
  }

  const allDays: UpdateDayGroup[] = Array.from(byDate.entries())
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([date, entries]) => ({
      date,
      formattedDate: formatUpdateDate(date),
      entries:
        category === UPDATE_CATEGORIES.ALL
          ? entries
          : entries.filter((entry) => entry.category === category),
    }))
    .filter((day) => day.entries.length > 0);

  const totalDays = allDays.length;
  const totalUpdates = allDays.reduce((sum, day) => sum + day.entries.length, 0);
  const sliced = allDays.slice(offset, offset + limit);
  const nextOffset = offset + sliced.length < totalDays ? offset + sliced.length : null;

  return {
    days: sliced,
    totalDays,
    totalUpdates,
    hasMore: nextOffset !== null,
    nextOffset,
  };
}
