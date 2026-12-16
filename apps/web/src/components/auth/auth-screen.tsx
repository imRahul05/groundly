'use client';

import { useEffect, useState } from 'react';
import { ArrowRight, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { LEGAL_PATHS, LegalLink } from '@/components/legal/legal-page';
import { Button } from '@/components/ui/button';
import { ThemeToggle } from '@/components/ui/theme-toggle';
import { VerificationShowcase } from './verification-showcase';

interface AuthScreenProps {
  onGoogleSignIn: () => Promise<void>;
  isSubmitting: boolean;
}

const CAPABILITY_PILLS = [
  'Row-Level Security',
  'Atomic v2 Versioning',
  'BYOK Vault',
] as const;

const FOOTER_STACK = [
  'Next.js 16',
  'Express 5',
  'Neon pgvector + RLS',
  'Neon Auth',
  'Object Storage',
] as const;

export function AuthScreen({ onGoogleSignIn, isSubmitting }: AuthScreenProps) {
  const [authVerb, setAuthVerb] = useState<'in' | 'up'>('in');

  useEffect(() => {
    if (
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    ) {
      return;
    }

    const timer = window.setInterval(() => {
      setAuthVerb((prev) => (prev === 'in' ? 'up' : 'in'));
    }, 2400);

    return () => window.clearInterval(timer);
  }, []);

  async function handleGoogleClick() {
    try {
      await onGoogleSignIn();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'Google authentication failed'
      );
    }
  }

  return (
    <div className="min-h-dvh w-full bg-background text-foreground grid grid-cols-1 lg:grid-cols-2">
      {/* Left Half: Theme-Aware Editorial Animated Showcase (Desktop/Laptop) */}
      <section className="relative hidden lg:flex flex-col justify-between overflow-hidden border-r border-border/70 bg-muted/35 p-10 xl:p-14 text-foreground dark:border-white/10 dark:bg-zinc-950 dark:text-zinc-100">
        {/* Subtle Ambient Glow */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(circle_at_25%_20%,rgba(16,185,129,0.10),transparent_48%),radial-gradient(circle_at_80%_85%,rgba(15,23,42,0.04),transparent_45%)] dark:bg-[radial-gradient(circle_at_25%_20%,rgba(16,185,129,0.12),transparent_48%),radial-gradient(circle_at_80%_85%,rgba(255,255,255,0.06),transparent_45%)]"
        />
        {/* Light Mode Dot Grid */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-60 dark:hidden"
          style={{
            backgroundImage:
              'radial-gradient(rgba(15,23,42,0.12) 1px, transparent 1px)',
            backgroundSize: '24px 24px',
          }}
        />
        {/* Dark Mode Dot Grid */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 hidden opacity-[0.18] dark:block"
          style={{
            backgroundImage:
              'radial-gradient(rgba(255,255,255,0.45) 1px, transparent 1px)',
            backgroundSize: '24px 24px',
          }}
        />

        {/* Brand Header */}
        <div className="relative z-10 flex items-center justify-between">
          <div className="inline-flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-foreground text-background text-sm font-bold tracking-tight">
              G
            </div>
            <span className="text-sm font-semibold tracking-tight">
              Groundly
            </span>
          </div>
          <span className="rounded-full border border-border/80 bg-background/75 px-2.5 py-1 text-[10px] uppercase tracking-widest text-muted-foreground dark:border-white/10 dark:bg-white/[0.04]">
            Grounded RAG
          </span>
        </div>

        {/* Center Headline + Animated Live Verification Showcase */}
        <div className="relative z-10 my-auto py-8 space-y-8">
          <div className="mx-auto max-w-[460px] space-y-2.5">
            <h1 className="text-2xl font-semibold tracking-tight xl:text-3xl leading-snug">
              Answers you can verify.
              <br />
              <span className="text-muted-foreground">
                Privacy you can prove.
              </span>
            </h1>
            <p className="text-xs leading-relaxed text-muted-foreground">
              Every answer grounded in exact pages, tables, and active versions.
            </p>
          </div>

          <VerificationShowcase />
        </div>

        {/* Minimal Left Footer */}
        <div className="relative z-10 flex items-center justify-between text-[11px] text-muted-foreground">
          <span>Zero-leakage tenant isolation</span>
          <span>1536-dim hybrid retrieval</span>
        </div>
      </section>

      {/* Right Half: Ultra-Clean Sign-In Surface */}
      <section className="flex min-h-dvh flex-col justify-between bg-background px-5 py-6 sm:px-8 lg:px-12">
        {/* Top Row (Mobile Brand / Desktop Status + Theme Toggle) */}
        <header className="flex items-center justify-between">
          <div className="inline-flex items-center gap-2.5 lg:invisible">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-foreground text-background text-sm font-bold">
              G
            </div>
            <span className="text-sm font-semibold tracking-tight">
              Groundly
            </span>
          </div>

          <div className="flex items-center gap-2">
            <span className="hidden sm:inline-flex items-center gap-1.5 rounded-full border border-border/80 bg-muted/40 px-2.5 py-1 text-[10px] text-muted-foreground">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
              Private Vault
            </span>
            <ThemeToggle />
          </div>
        </header>

        {/* Centered Minimal Auth Block */}
        <div className="mx-auto flex w-full max-w-[360px] flex-col py-10 lg:py-0 space-y-7">
          <div className="space-y-2 text-center lg:text-left">
            <p className="text-[11px] uppercase tracking-widest text-muted-foreground">
              Workspace Access
            </p>
            <h2
              aria-label="Sign in or sign up to Groundly"
              className="flex flex-wrap items-center justify-center gap-x-[0.35em] text-2xl font-semibold leading-[1.25] tracking-tight sm:text-[1.65rem] lg:justify-start"
            >
              <span>Sign</span>
              <span
                aria-hidden="true"
                className="relative inline-block h-[1.25em] overflow-hidden text-emerald-600 dark:text-emerald-400"
              >
                <span className="invisible select-none">up</span>
                <span
                  className={`absolute inset-0 inline-block transition-all duration-500 ease-out ${
                    authVerb === 'in'
                      ? 'translate-y-0 opacity-100'
                      : '-translate-y-full opacity-0'
                  }`}
                >
                  in
                </span>
                <span
                  className={`absolute inset-0 inline-block transition-all duration-500 ease-out ${
                    authVerb === 'up'
                      ? 'translate-y-0 opacity-100'
                      : 'translate-y-full opacity-0'
                  }`}
                >
                  up
                </span>
              </span>
              <span>to Groundly</span>
            </h2>
            <p className="text-xs leading-relaxed text-muted-foreground">
              Continue with Google to open your vault — new accounts are created
              automatically on first sign-in.
            </p>
          </div>

          <div className="space-y-3">
            <Button
              type="button"
              size="lg"
              disabled={isSubmitting}
              onClick={() => void handleGoogleClick()}
              className="group h-12 w-full justify-between rounded-xl px-4 text-xs font-medium shadow-xs transition-all hover:shadow-md"
            >
              <span className="inline-flex items-center gap-2.5">
                {isSubmitting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <GoogleColorIcon />
                )}
                <span>Continue with Google</span>
              </span>
              <ArrowRight className="h-3.5 w-3.5 opacity-60 transition-transform group-hover:translate-x-0.5 group-hover:opacity-100" />
            </Button>

            <p className="text-center text-[11px] text-muted-foreground lg:text-left">
              New here? Your private workspace is provisioned automatically.
            </p>
            <p className="text-center font-prose text-xs leading-relaxed text-muted-foreground lg:text-left">
              By continuing, you agree to the{' '}
              <LegalLink href={LEGAL_PATHS.TERMS}>Terms of Service</LegalLink> and{' '}
              <LegalLink href={LEGAL_PATHS.PRIVACY}>Privacy Policy</LegalLink>.
            </p>
          </div>

          {/* Ultra-clean Capability Micro-Pills */}
          <div className="flex flex-wrap items-center justify-center gap-1.5 border-t border-border/60 pt-5 lg:justify-start">
            {CAPABILITY_PILLS.map((pill) => (
              <span
                key={pill}
                className="rounded-md border border-border/75 bg-muted/35 px-2 py-1 text-[10px] text-muted-foreground"
              >
                {pill}
              </span>
            ))}
          </div>

          {/* Compact Animated Showcase for Mobile / Tablet Below the Fold */}
          <div className="pt-4 lg:hidden">
            <div className="rounded-2xl border border-border/80 bg-muted/35 p-4 text-foreground shadow-sm dark:border-white/10 dark:bg-zinc-950 dark:text-zinc-100">
              <VerificationShowcase />
            </div>
          </div>
        </div>

        {/* Clean Minimal Footer */}
        <footer className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 border-t border-border/50 pt-4 text-[10px] text-muted-foreground lg:justify-start">
          {FOOTER_STACK.map((item, idx) => (
            <span key={item} className="inline-flex items-center gap-2">
              {idx > 0 && (
                <span aria-hidden="true" className="text-border">
                  ·
                </span>
              )}
              <span>{item}</span>
            </span>
          ))}
        </footer>
      </section>
    </div>
  );
}

function GoogleColorIcon() {
  return (
    <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.51h6.45a5.52 5.52 0 0 1-2.39 3.62v3.01h3.87c2.26-2.08 3.56-5.15 3.56-8.87Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.07 7.93-2.91l-3.87-3.01c-1.07.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.72-4.95H1.28v3.1A12 12 0 0 0 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.28A7.2 7.2 0 0 1 4.9 12c0-.79.14-1.56.38-2.28v-3.1H1.28A12 12 0 0 0 0 12c0 1.94.46 3.77 1.28 5.38l4-3.1Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.77c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.28 6.62l4 3.1c.95-2.84 3.6-4.95 6.72-4.95Z"
      />
    </svg>
  );
}
