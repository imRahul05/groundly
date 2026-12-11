'use client';

import {
  FileCheck2,
  GitBranch,
  KeyRound,
  Loader2,
  ShieldCheck,
  Table2,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';

interface AuthScreenProps {
  onGoogleSignIn: () => Promise<void>;
  isSubmitting: boolean;
}

const GUARANTEES = [
  {
    icon: ShieldCheck,
    title: 'Neon Postgres RLS + Managed Auth',
    desc: 'Every query, chunk, and vector is locked to your Google identity at the database engine layer.',
  },
  {
    icon: GitBranch,
    title: 'Atomic Document Versioning',
    desc: 'Upload v2 of any contract or policy — answers immediately switch and never cite v1.',
  },
  {
    icon: Table2,
    title: 'Table-Aware Hybrid RAG',
    desc: 'LlamaParse Markdown tables + Neon pgvector + lexical RRF keep rows & columns intact.',
  },
  {
    icon: KeyRound,
    title: 'Bring Your Own Key (1-Click Delete)',
    desc: 'Encrypted AES-256-GCM or zero-persistence session mode — remove your keys anytime.',
  },
  {
    icon: FileCheck2,
    title: 'Strict Grounding & Abstention',
    desc: 'Clickable page-level citations on every claim; abstains instead of hallucinating.',
  },
  {
    icon: Trash2,
    title: 'True Cascading Hard Delete',
    desc: 'Deleting a document purges vectors, chunks, versions, and Neon Object Storage files atomically.',
  },
] as const;

const STACK_ITEMS = [
  'Next.js 16',
  'Express 5',
  'Neon Postgres (pgvector + RLS)',
  'Neon Managed Better Auth',
  'Neon Object Storage',
] as const;

export function AuthScreen({ onGoogleSignIn, isSubmitting }: AuthScreenProps) {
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
    <div className="min-h-dvh bg-background text-foreground flex flex-col">
      {/* Top Brand Bar */}
      <header className="w-full border-b border-border/60 bg-background/80 backdrop-blur-xs">
        <div className="mx-auto flex h-14 w-full max-w-6xl items-center justify-between px-4 sm:px-6 lg:px-8">
          <div className="inline-flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-foreground text-background font-mono text-xs font-bold">
              VL
            </div>
            <span className="text-base font-semibold tracking-tight sm:text-lg">
              VeriLens
            </span>
            <span className="rounded-full border border-border bg-muted/40 px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
              Grounded RAG
            </span>
          </div>

          <span className="hidden font-mono text-[11px] text-muted-foreground sm:inline-flex items-center gap-1.5">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
            Private Document Vault
          </span>
        </div>
      </header>

      {/* Main Centered Responsive Content */}
      <main className="flex flex-1 items-center bg-muted/20">
        <div className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6 sm:py-12 lg:px-8 lg:py-14">
          <div className="grid grid-cols-1 gap-8 lg:grid-cols-12 lg:items-center lg:gap-x-12 lg:gap-y-7 xl:gap-x-16">
            {/* Hero Intro — Top on mobile, Top-Left on desktop */}
            <div className="space-y-3 text-left lg:col-span-7">
              <h1 className="text-3xl font-semibold tracking-tight text-balance sm:text-4xl lg:text-[2.6rem] lg:leading-[1.12]">
                Answers you can verify. Privacy you can prove.
              </h1>
              <p className="max-w-xl text-sm leading-relaxed text-muted-foreground sm:text-base">
                Upload dense contracts, policies, manuals, and table-heavy PDFs.
                Ask plain-language questions and inspect the exact passage
                behind every claim.
              </p>
            </div>

            {/* Auth Card — Above the fold on mobile (2nd), Vertically Centered Right on desktop */}
            <div className="flex w-full justify-center lg:col-span-5 lg:row-span-2 lg:justify-end lg:self-center">
              <Card className="w-full max-w-md border-border/80 bg-card shadow-sm lg:max-w-[400px]">
                <CardHeader className="space-y-1.5 text-center pb-4">
                  <CardTitle className="text-xl tracking-tight">
                    Continue to VeriLens
                  </CardTitle>
                  <CardDescription className="text-xs leading-relaxed">
                    Sign in with Google to open your private document vault. New
                    users are automatically registered on first sign-in.
                  </CardDescription>
                </CardHeader>

                <CardContent className="space-y-4">
                  <Button
                    type="button"
                    size="lg"
                    disabled={isSubmitting}
                    onClick={() => void handleGoogleClick()}
                    className="h-11 w-full gap-2.5 text-sm font-medium"
                  >
                    {isSubmitting ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <GoogleGlyph />
                    )}
                    <span>Continue with Google</span>
                  </Button>

                  <div className="space-y-1 rounded-lg border border-border/70 bg-muted/40 p-3.5 text-[11px] leading-relaxed text-muted-foreground">
                    <p className="font-medium text-foreground/90">
                      Powered by Neon Managed Better Auth
                    </p>
                    <p>
                      Zero passwords stored. Short-lived Ed25519 JWTs verified
                      via Neon JWKS isolate your documents, embeddings, and BYOK
                      API keys.
                    </p>
                  </div>
                </CardContent>
              </Card>
            </div>

            {/* Guarantees Grid — Below CTA on mobile, Bottom-Left under Hero on desktop */}
            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:col-span-7">
              {GUARANTEES.map((item) => {
                const Icon = item.icon;
                return (
                  <div
                    key={item.title}
                    className="flex flex-col gap-1.5 rounded-xl border border-border/75 bg-card/85 p-4 transition-colors hover:border-border"
                  >
                    <div className="flex items-center gap-2">
                      <Icon className="h-4 w-4 shrink-0 text-foreground/80" />
                      <h2 className="text-xs font-semibold tracking-tight">
                        {item.title}
                      </h2>
                    </div>
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      {item.desc}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </main>

      {/* Subtle Centered Footer */}
      <footer className="w-full border-t border-border/60 bg-background">
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-center gap-x-3 gap-y-1.5 px-4 py-4 font-mono text-[11px] text-muted-foreground sm:justify-between sm:px-6 lg:px-8">
          <div className="flex flex-wrap items-center justify-center gap-x-2.5 gap-y-1 sm:justify-start">
            {STACK_ITEMS.map((item, idx) => (
              <span key={item} className="inline-flex items-center gap-2.5">
                {idx > 0 && (
                  <span aria-hidden="true" className="text-border">
                    ·
                  </span>
                )}
                <span>{item}</span>
              </span>
            ))}
          </div>
          <span className="hidden text-[11px] text-muted-foreground/80 md:inline">
            Zero-leakage tenant isolation
          </span>
        </div>
      </footer>
    </div>
  );
}

function GoogleGlyph() {
  return (
    <svg className="h-4 w-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="currentColor"
        d="M21.35 11.1h-9.18v2.98h5.27c-.23 1.47-1.71 4.31-5.27 4.31-3.17 0-5.76-2.63-5.76-5.89s2.59-5.89 5.76-5.89c1.81 0 3.02.77 3.71 1.43l2.53-2.44C16.79 4.09 14.69 3.2 12.17 3.2 7.12 3.2 3.05 7.27 3.05 12.5s4.07 9.3 9.12 9.3c5.26 0 8.75-3.7 8.75-8.91 0-.6-.06-1.06-.15-1.79z"
      />
    </svg>
  );
}
