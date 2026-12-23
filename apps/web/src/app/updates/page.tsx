import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowLeft, ArrowUpRight } from 'lucide-react';
import { UpdatesFeed } from '@/components/updates/updates-feed';
import { GITHUB_REPO_URL } from '@/lib/updates-parser';
import { loadUpdatesFeed } from '@/lib/updates-server';

export const revalidate = 300;

export const metadata: Metadata = {
  title: 'Updates — Groundly',
  description:
    'Product updates, improvements, and fixes shipped to Groundly — synced automatically from our changelog and main branch.',
};

const INITIAL_DAYS_PER_PAGE = 4;

export default async function UpdatesPage() {
  const initialPage = await loadUpdatesFeed({
    offset: 0,
    limit: INITIAL_DAYS_PER_PAGE,
  });

  return (
    <div className="min-h-dvh bg-background text-foreground">
      <header className="border-b border-border/60">
        <div className="mx-auto flex h-14 max-w-3xl items-center justify-between px-5 sm:px-6">
          <Link
            href="/"
            className="inline-flex items-center gap-2 text-sm font-semibold tracking-tight text-foreground transition-opacity hover:opacity-80"
          >
            <ArrowLeft className="size-3.5 text-muted-foreground" />
            Groundly
          </Link>
          <div className="flex items-center gap-4 text-xs text-muted-foreground">
            <a
              href={`${GITHUB_REPO_URL}/commits/main`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 transition-colors hover:text-foreground"
            >
              GitHub
              <ArrowUpRight className="size-3" />
            </a>
            <Link
              href="/home"
              className="rounded-full bg-foreground px-3.5 py-1.5 font-medium text-background transition-opacity hover:opacity-90"
            >
              Open app
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-5 py-12 sm:px-6 sm:py-16">
        <div className="mb-10 space-y-3">
          <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">
            Updates
          </h1>
          <p className="max-w-xl text-[15px] leading-relaxed text-muted-foreground">
            New features, improvements, and fixes shipped to Groundly—pulled
            automatically from our changelog and latest commits on{' '}
            <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground">
              main
            </code>
            .
          </p>
        </div>

        <UpdatesFeed
          initialPage={initialPage}
          pageSize={INITIAL_DAYS_PER_PAGE}
        />
      </main>
    </div>
  );
}
