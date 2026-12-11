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
    <div className="min-h-screen bg-background text-foreground flex flex-col lg:flex-row">
      <div className="flex-1 flex flex-col justify-between border-b lg:border-b-0 lg:border-r border-border/70 bg-muted/25 p-8 lg:p-14">
        <div className="space-y-8 max-w-xl">
          <div className="inline-flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-foreground text-background font-mono text-sm font-bold">
              VL
            </div>
            <span className="text-lg font-semibold tracking-tight">
              VeriLens
            </span>
            <span className="rounded-full border border-border px-2 py-0.5 font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
              Grounded RAG
            </span>
          </div>

          <div className="space-y-3">
            <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">
              Answers you can verify. Privacy you can prove.
            </h1>
            <p className="text-sm leading-relaxed text-muted-foreground sm:text-base">
              Upload dense contracts, policies, manuals, and table-heavy PDFs.
              Ask plain-language questions and inspect the exact passage behind
              every claim.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 pt-2">
            {GUARANTEES.map((item) => {
              const Icon = item.icon;
              return (
                <div
                  key={item.title}
                  className="rounded-xl border border-border/70 bg-card/70 p-4 space-y-1.5"
                >
                  <div className="flex items-center gap-2">
                    <Icon className="h-4 w-4 text-foreground/80" />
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

        <p className="mt-8 font-mono text-[11px] text-muted-foreground">
          Next.js 16 · Express 5 · Neon Postgres (pgvector + RLS) · Neon Managed Better Auth · Neon Object Storage
        </p>
      </div>

      <div className="flex w-full items-center justify-center p-6 lg:w-[480px] lg:p-12">
        <Card className="w-full max-w-sm border-border/80 shadow-sm">
          <CardHeader className="space-y-1.5 text-center">
            <CardTitle className="text-xl tracking-tight">
              Continue to VeriLens
            </CardTitle>
            <CardDescription className="text-xs leading-relaxed">
              Sign in with Google to open your private document vault. New users
              are automatically registered on first sign-in.
            </CardDescription>
          </CardHeader>

          <CardContent className="space-y-4">
            <Button
              type="button"
              size="lg"
              disabled={isSubmitting}
              onClick={() => void handleGoogleClick()}
              className="w-full h-11 gap-2.5 text-sm font-medium"
            >
              {isSubmitting ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <GoogleGlyph />
              )}
              <span>Continue with Google</span>
            </Button>

            <div className="rounded-lg border border-border/70 bg-muted/35 p-3 text-[11px] leading-relaxed text-muted-foreground space-y-1">
              <p className="font-medium text-foreground/90">
                Powered by Neon Managed Better Auth
              </p>
              <p>
                Zero passwords stored. Short-lived Ed25519 JWTs verified via
                Neon JWKS isolate your documents, embeddings, and BYOK API keys.
              </p>
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function GoogleGlyph() {
  return (
    <svg className="h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="currentColor"
        d="M21.35 11.1h-9.18v2.98h5.27c-.23 1.47-1.71 4.31-5.27 4.31-3.17 0-5.76-2.63-5.76-5.89s2.59-5.89 5.76-5.89c1.81 0 3.02.77 3.71 1.43l2.53-2.44C16.79 4.09 14.69 3.2 12.17 3.2 7.12 3.2 3.05 7.27 3.05 12.5s4.07 9.3 9.12 9.3c5.26 0 8.75-3.7 8.75-8.91 0-.6-.06-1.06-.15-1.79z"
      />
    </svg>
  );
}
