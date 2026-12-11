'use client';

import { useState, type FormEvent } from 'react';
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
import type { AuthUser, LoginInput, RegisterInput } from '@verilens/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

interface AuthScreenProps {
  onLogin: (input: LoginInput) => Promise<AuthUser>;
  onRegister: (input: RegisterInput) => Promise<AuthUser>;
  isSubmitting: boolean;
}

const GUARANTEES = [
  {
    icon: ShieldCheck,
    title: 'Tenant-Isolated with Postgres RLS',
    desc: 'Every query, chunk, and vector is locked to your account at the database layer.',
  },
  {
    icon: GitBranch,
    title: 'Atomic Document Versioning',
    desc: 'Upload v2 of any contract or policy — answers immediately switch and never cite v1.',
  },
  {
    icon: Table2,
    title: 'Table-Aware Hybrid RAG',
    desc: 'LlamaParse Markdown tables + pgvector + lexical RRF keep rows & columns intact.',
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
    desc: 'Deleting a document purges vectors, chunks, versions, and raw files atomically.',
  },
] as const;

export function AuthScreen({
  onLogin,
  onRegister,
  isSubmitting,
}: AuthScreenProps) {
  const [mode, setMode] = useState<'login' | 'register'>('register');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    try {
      if (mode === 'login') {
        await onLogin({ email, password });
        toast.success('Welcome back.');
      } else {
        await onRegister({ name, email, password });
        toast.success('Workspace created.');
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Authentication failed');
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
          Built with Next.js 16 · Express 5 · Vercel AI SDK · Neon pgvector · LlamaParse · Deepgram
        </p>
      </div>

      <div className="flex w-full items-center justify-center p-6 lg:w-[480px] lg:p-12">
        <Card className="w-full max-w-sm border-border/80 shadow-sm">
          <CardHeader className="space-y-1">
            <CardTitle className="text-xl tracking-tight">
              {mode === 'login' ? 'Sign in to VeriLens' : 'Create your private vault'}
            </CardTitle>
            <CardDescription className="text-xs">
              {mode === 'login'
                ? 'Access your encrypted documents and conversation history.'
                : 'Your documents and API keys stay strictly isolated to your account.'}
            </CardDescription>
          </CardHeader>

          <CardContent>
            <Tabs
              value={mode}
              onValueChange={(v) => setMode(v as 'login' | 'register')}
              className="space-y-4"
            >
              <TabsList className="grid w-full grid-cols-2">
                <TabsTrigger value="register">Sign up</TabsTrigger>
                <TabsTrigger value="login">Sign in</TabsTrigger>
              </TabsList>

              <TabsContent value="register" className="mt-0">
                <form onSubmit={handleSubmit} className="space-y-3.5">
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium" htmlFor="reg-name">
                      Full name
                    </label>
                    <Input
                      id="reg-name"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Alex Rivera"
                      required
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium" htmlFor="reg-email">
                      Email
                    </label>
                    <Input
                      id="reg-email"
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="alex@company.com"
                      required
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium" htmlFor="reg-pass">
                      Password
                    </label>
                    <Input
                      id="reg-pass"
                      type="password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Min. 8 characters"
                      minLength={8}
                      required
                    />
                  </div>
                  <Button type="submit" className="w-full" disabled={isSubmitting}>
                    {isSubmitting && (
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    )}
                    Create private workspace
                  </Button>
                </form>
              </TabsContent>

              <TabsContent value="login" className="mt-0">
                <form onSubmit={handleSubmit} className="space-y-3.5">
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium" htmlFor="login-email">
                      Email
                    </label>
                    <Input
                      id="login-email"
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="alex@company.com"
                      required
                    />
                  </div>
                  <div className="space-y-1.5">
                    <label className="text-xs font-medium" htmlFor="login-pass">
                      Password
                    </label>
                    <Input
                      id="login-pass"
                      type="password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      required
                    />
                  </div>
                  <Button type="submit" className="w-full" disabled={isSubmitting}>
                    {isSubmitting && (
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                    )}
                    Sign in
                  </Button>
                </form>
              </TabsContent>
            </Tabs>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
