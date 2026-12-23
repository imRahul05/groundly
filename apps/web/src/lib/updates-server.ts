import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import {
  GITHUB_REPO,
  convertGitHubCommitToEntry,
  mergeAndPaginateUpdates,
  parseChangelogMarkdown,
  type UpdateCategoryFilter,
  type UpdateEntry,
  type UpdatesPageResponse,
} from './updates-parser';

const RAW_CHANGELOG_URL = `https://raw.githubusercontent.com/${GITHUB_REPO}/main/CHANGELOG.md`;
const GITHUB_COMMITS_URL = `https://api.github.com/repos/${GITHUB_REPO}/commits?sha=main&per_page=30`;
const REVALIDATE_SECONDS = 300;

const githubCommitListSchema = z.array(
  z.object({
    sha: z.string(),
    html_url: z.string().url(),
    commit: z.object({
      message: z.string(),
      author: z
        .object({
          date: z.string().optional(),
        })
        .nullable()
        .optional(),
      committer: z
        .object({
          date: z.string().optional(),
        })
        .nullable()
        .optional(),
    }),
  })
);

async function readLocalChangelog(): Promise<string | null> {
  const candidates = [
    path.resolve(process.cwd(), '../../CHANGELOG.md'),
    path.resolve(process.cwd(), 'CHANGELOG.md'),
  ];
  for (const candidate of candidates) {
    try {
      const content = await fs.readFile(/*turbopackIgnore: true*/ candidate, 'utf-8');
      if (content.trim().length > 0) {
        return content;
      }
    } catch {
      // Try next location.
    }
  }
  return null;
}

async function fetchRemoteChangelog(): Promise<string> {
  try {
    const response = await fetch(RAW_CHANGELOG_URL, {
      next: { revalidate: REVALIDATE_SECONDS },
    });
    if (!response.ok) return '';
    return await response.text();
  } catch {
    return '';
  }
}

async function fetchRecentGitHubCommits(): Promise<UpdateEntry[]> {
  try {
    const headers: Record<string, string> = {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'Groundly-Updates/1.0',
    };
    if (process.env.GITHUB_TOKEN) {
      headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
    }

    const response = await fetch(GITHUB_COMMITS_URL, {
      headers,
      next: { revalidate: REVALIDATE_SECONDS },
    });
    if (!response.ok) {
      return [];
    }

    const parsed = githubCommitListSchema.safeParse(await response.json());
    if (!parsed.success) {
      return [];
    }

    return parsed.data
      .map((item) =>
        convertGitHubCommitToEntry({
          sha: item.sha,
          htmlUrl: item.html_url,
          message: item.commit.message,
          dateIso:
            item.commit.committer?.date ?? item.commit.author?.date ?? '',
        })
      )
      .filter((entry): entry is UpdateEntry => entry !== null);
  } catch {
    return [];
  }
}

/**
 * Loads Groundly's dynamic changelog feed by combining `CHANGELOG.md` (local
 * file or raw GitHub fallback) with live `main` commits (5-minute ISR cache).
 */
export async function loadUpdatesFeed(params: {
  category?: UpdateCategoryFilter;
  offset?: number;
  limit?: number;
}): Promise<UpdatesPageResponse> {
  const [localMarkdown, commitEntries] = await Promise.all([
    readLocalChangelog(),
    fetchRecentGitHubCommits(),
  ]);

  const markdown = localMarkdown ?? (await fetchRemoteChangelog());
  const changelogDays = parseChangelogMarkdown(markdown);

  return mergeAndPaginateUpdates({
    changelogDays,
    commitEntries,
    category: params.category,
    offset: params.offset,
    limit: params.limit,
  });
}
