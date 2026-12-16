import type { ReactNode } from 'react';
import Link from 'next/link';
import { ThemeToggle } from '@/components/ui/theme-toggle';

export const LEGAL_PATHS = { PRIVACY: '/privacy', TERMS: '/terms' } as const;

/** Public contact point; asks people to keep private details out of it. */
export const CONTACT_URL = 'https://github.com/imRahul05/groundly/issues';

interface LegalPageProps {
  title: string;
  summary: string;
  updated: string;
  otherPage: { href: string; label: string };
  children: ReactNode;
}

export function LegalPage({
  title,
  summary,
  updated,
  otherPage,
  children,
}: LegalPageProps) {
  return (
    <div className="min-h-dvh bg-background text-foreground">
      <header className="mx-auto flex max-w-2xl items-center justify-between px-5 py-6">
        <Link
          href="/"
          className="inline-flex items-center gap-2.5 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span
            aria-hidden="true"
            className="flex size-8 items-center justify-center rounded-lg bg-foreground text-sm font-bold text-background"
          >
            G
          </span>
          <span className="text-sm font-semibold tracking-tight">Groundly</span>
        </Link>
        <ThemeToggle />
      </header>

      <main className="mx-auto max-w-2xl px-5 pb-20 pt-8 sm:pt-12">
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
          {title}
        </h1>
        <p className="mt-3 font-prose text-[15px] leading-relaxed text-muted-foreground">
          {summary}
        </p>
        <p className="mt-2 font-prose text-[13px] text-muted-foreground">
          Last updated {updated}
        </p>
        <div className="mt-10 space-y-10">{children}</div>
      </main>

      <footer className="mx-auto flex max-w-2xl gap-5 border-t border-border/60 px-5 py-6 font-prose text-[13px]">
        <LegalLink href={otherPage.href}>{otherPage.label}</LegalLink>
        <LegalLink href="/">Back to Groundly</LegalLink>
      </footer>
    </div>
  );
}

export function LegalSection({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) {
  return (
    <section className="space-y-3 font-prose text-[15px] leading-[1.7] text-foreground/90 [&_li]:pl-1 [&_strong]:font-semibold [&_strong]:text-foreground [&_ul]:list-disc [&_ul]:space-y-1.5 [&_ul]:pl-5 [&_ul]:marker:text-muted-foreground">
      <h2 className="font-sans text-base font-semibold tracking-tight text-foreground">
        {title}
      </h2>
      {children}
    </section>
  );
}

export function LegalLink({
  href,
  children,
}: {
  href: string;
  children: ReactNode;
}) {
  return (
    <Link
      href={href}
      className="rounded-sm text-foreground underline decoration-border underline-offset-4 outline-none transition-colors hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring"
    >
      {children}
    </Link>
  );
}
