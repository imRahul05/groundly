'use client';

import { useState, type ClipboardEvent, type DragEvent, type MouseEvent } from 'react';
import {
  CheckCircle2,
  FileSpreadsheet,
  KeyRound,
  Loader2,
  Lock,
  Mic,
  ShieldCheck,
  Trash2,
  Zap,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  KEY_PROVIDERS,
  LLM_PROVIDERS,
  STT_MODEL_IDS,
  getModelsByProvider,
  type DemoLlamaParseQuota,
  type DemoTokenQuota,
  type KeyProvider,
  type KeyStatusItem,
  type LlmProvider,
  type TestKeyResponse,
  type UpsertKeyInput,
} from '@groundly/shared';
import { Progress } from '@/components/ui/progress';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ProviderLogo } from '@/components/ai-elements/provider-logo';
import type { SessionKeyFlags } from '@/lib/session-keys';

interface ProviderMeta {
  id: KeyProvider;
  group: 'llm' | 'pipeline';
  llmProvider?: LlmProvider;
  label: string;
  role: string;
  placeholder: string;
  docsNote: string;
}

function summarizeModels(provider: LlmProvider): string {
  return getModelsByProvider(provider)
    .map((m) => m.shortLabel)
    .join(' · ');
}

function blockSecretExtraction(
  event: ClipboardEvent<HTMLInputElement> | MouseEvent<HTMLInputElement> | DragEvent<HTMLInputElement>
): void {
  event.preventDefault();
}

const PROVIDER_META: readonly ProviderMeta[] = [
  {
    id: KEY_PROVIDERS.GOOGLE,
    group: 'llm',
    llmProvider: LLM_PROVIDERS.GOOGLE,
    label: 'Google Gemini',
    role: `${summarizeModels(LLM_PROVIDERS.GOOGLE)} + 1536d Embeddings`,
    placeholder: 'Paste your Gemini key (hidden)',
    docsNote: 'Optional BYOK override — workspace default runs server-side',
  },
  {
    id: KEY_PROVIDERS.ANTHROPIC,
    group: 'llm',
    llmProvider: LLM_PROVIDERS.ANTHROPIC,
    label: 'Anthropic Claude',
    role: `${summarizeModels(LLM_PROVIDERS.ANTHROPIC)}`,
    placeholder: 'Paste your Anthropic key (hidden)',
    docsNote: 'Adaptive thinking; uses Google or OpenAI for embeddings',
  },
  {
    id: KEY_PROVIDERS.OPENAI,
    group: 'llm',
    llmProvider: LLM_PROVIDERS.OPENAI,
    label: 'OpenAI',
    role: `${summarizeModels(LLM_PROVIDERS.OPENAI)} + 1536d Embeddings`,
    placeholder: 'Paste your OpenAI key (hidden)',
    docsNote: 'Full reasoning effort control (Off to Max)',
  },
  {
    id: KEY_PROVIDERS.LLAMAPARSE,
    group: 'pipeline',
    label: 'LlamaParse',
    role: 'High-fidelity PDF table extraction',
    placeholder: 'Paste your LlamaCloud key (hidden)',
    docsNote: 'Optional — falls back to local PDF parser when unset',
  },
  {
    id: KEY_PROVIDERS.DEEPGRAM,
    group: 'pipeline',
    label: 'Deepgram STT',
    role: `Voice dictation (${STT_MODEL_IDS.DEEPGRAM})`,
    placeholder: 'Paste your Deepgram key (hidden)',
    docsNote: 'Optional — falls back to Browser Speech API when unset',
  },
] as const;

interface KeyVaultDialogProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  keys: KeyStatusItem[];
  demoTokenQuota?: DemoTokenQuota | null;
  demoLlamaParseQuota?: DemoLlamaParseQuota | null;
  sessionKeyFlags: SessionKeyFlags;
  onSaveEncrypted: (input: UpsertKeyInput) => Promise<{
    provider: string;
    keyHint: string;
    updatedAt: string;
  }>;
  onSaveSessionOnly: (provider: KeyProvider, rawKey: string) => void;
  onDeleteKey: (provider: KeyProvider) => Promise<boolean>;
  onDeleteSessionKey: (provider: KeyProvider) => void;
  onTestKey: (params: {
    provider: KeyProvider;
    apiKey?: string;
  }) => Promise<TestKeyResponse>;
  isBusy: boolean;
}

export function KeyVaultDialog({
  isOpen,
  onOpenChange,
  keys,
  demoTokenQuota = null,
  demoLlamaParseQuota = null,
  sessionKeyFlags,
  onSaveEncrypted,
  onSaveSessionOnly,
  onDeleteKey,
  onDeleteSessionKey,
  onTestKey,
  isBusy,
}: KeyVaultDialogProps) {
  const [storageMode, setStorageMode] = useState<'encrypted' | 'session'>(
    'encrypted'
  );
  const [drafts, setDrafts] = useState<Partial<Record<KeyProvider, string>>>(
    {}
  );
  const [testingProvider, setTestingProvider] = useState<KeyProvider | null>(
    null
  );

  const statusMap = new Map(keys.map((k) => [k.provider, k]));

  const activeCount = PROVIDER_META.filter((meta) => {
    const status = statusMap.get(meta.id);
    return Boolean(
      sessionKeyFlags[meta.id] || status?.hasUserKey || status?.hasServerDemoKey
    );
  }).length;

  const hasBuiltInDemoLlm = keys.some(
    (k) =>
      k.hasServerDemoKey &&
      !k.hasUserKey &&
      !sessionKeyFlags[k.provider] &&
      (k.provider === KEY_PROVIDERS.GOOGLE ||
        k.provider === KEY_PROVIDERS.OPENAI ||
        k.provider === KEY_PROVIDERS.ANTHROPIC)
  );
  const demoQuotaPct = demoTokenQuota
    ? Math.min(
        100,
        Math.round(
          (demoTokenQuota.used / Math.max(demoTokenQuota.limit, 1)) * 100
        )
      )
    : 0;
  const isDemoQuotaExhausted = Boolean(
    demoTokenQuota && demoTokenQuota.used >= demoTokenQuota.limit
  );

  const hasBuiltInDemoLlamaParse = keys.some(
    (k) =>
      k.provider === KEY_PROVIDERS.LLAMAPARSE &&
      k.hasServerDemoKey &&
      !k.hasUserKey &&
      !sessionKeyFlags[KEY_PROVIDERS.LLAMAPARSE]
  );
  const llamaQuotaPct = demoLlamaParseQuota
    ? Math.min(
        100,
        Math.round(
          (demoLlamaParseQuota.used / Math.max(demoLlamaParseQuota.limit, 1)) *
            100
        )
      )
    : 0;
  const isLlamaQuotaExhausted = Boolean(
    demoLlamaParseQuota &&
      demoLlamaParseQuota.used >= demoLlamaParseQuota.limit
  );
  const llamaPagesUsed = demoLlamaParseQuota
    ? Math.floor(
        demoLlamaParseQuota.used /
          Math.max(demoLlamaParseQuota.creditsPerPage, 1)
      )
    : 0;
  const llamaPagesLimit = demoLlamaParseQuota
    ? Math.floor(
        demoLlamaParseQuota.limit /
          Math.max(demoLlamaParseQuota.creditsPerPage, 1)
      )
    : 0;

  const llmProviders = PROVIDER_META.filter((m) => m.group === 'llm');
  const pipelineProviders = PROVIDER_META.filter((m) => m.group === 'pipeline');

  function handleDialogOpenChange(nextOpen: boolean) {
    if (!nextOpen) {
      // Wipe any unsaved key drafts from React state immediately on close
      setDrafts({});
    }
    onOpenChange(nextOpen);
  }

  async function handleSave(provider: KeyProvider) {
    const rawKey = (drafts[provider] ?? '').trim();
    if (rawKey.length < 8) {
      toast.error('Please enter a valid API key.');
      return;
    }

    try {
      if (storageMode === 'session') {
        onSaveSessionOnly(provider, rawKey);
        setDrafts((prev) => ({ ...prev, [provider]: '' }));
        toast.success(
          `${provider} key stored in tab memory only (zero DB persistence).`
        );
      } else {
        await onSaveEncrypted({ provider, apiKey: rawKey });
        setDrafts((prev) => ({ ...prev, [provider]: '' }));
        toast.success(`${provider} key encrypted (AES-256-GCM) and saved.`);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to save key');
    }
  }

  async function handleDelete(provider: KeyProvider) {
    try {
      onDeleteSessionKey(provider);
      await onDeleteKey(provider);
      setDrafts((prev) => ({ ...prev, [provider]: '' }));
      toast.success(`${provider} key permanently deleted.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to delete key');
    }
  }

  async function handleTest(provider: KeyProvider) {
    setTestingProvider(provider);
    try {
      const draft = (drafts[provider] ?? '').trim();
      const res = await onTestKey({
        provider,
        apiKey: draft.length >= 8 ? draft : undefined,
      });
      if (res.isValid) {
        toast.success(res.message);
      } else {
        toast.error(res.message);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Key test failed');
    } finally {
      setTestingProvider(null);
    }
  }

  function renderProviderCard(meta: ProviderMeta, extraClassName = '') {
    const status = statusMap.get(meta.id);
    const hasSession = Boolean(sessionKeyFlags[meta.id]);
    const hasSaved = Boolean(status?.hasUserKey);
    const hasDemo = Boolean(status?.hasServerDemoKey);
    const hasUserProvidedKey = hasSession || hasSaved;
    const isConnected = hasUserProvidedKey || hasDemo;
    const draftVal = drafts[meta.id] ?? '';
    const hasDraft = draftVal.trim().length >= 8;

    return (
      <div
        key={meta.id}
        className={`rounded-xl border p-3.5 transition-colors space-y-2.5 ${
          isConnected
            ? 'border-border/90 bg-card'
            : 'border-border/65 bg-muted/20'
        } ${extraClassName}`}
      >
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="flex items-start gap-2.5 min-w-0">
            <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border/80 bg-background text-foreground/85">
              {meta.llmProvider ? (
                <ProviderLogo
                  provider={meta.llmProvider}
                  className="h-4 w-4"
                />
              ) : meta.id === KEY_PROVIDERS.LLAMAPARSE ? (
                <FileSpreadsheet className="h-4 w-4" />
              ) : (
                <Mic className="h-4 w-4" />
              )}
            </div>

            <div className="min-w-0 space-y-0.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-xs font-semibold">{meta.label}</span>
                {hasSession && (
                  <span className="inline-flex select-none items-center gap-1 rounded-full bg-foreground px-2 py-0.5 text-[10px] text-background">
                    Session RAM
                  </span>
                )}
                {hasSaved && !hasSession && (
                  <span className="inline-flex select-none items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 text-[10px] text-emerald-700 dark:text-emerald-400">
                    <ShieldCheck className="h-3 w-3" />
                    Encrypted
                  </span>
                )}
                {!hasUserProvidedKey && hasDemo && (
                  <span className="inline-flex select-none items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 text-[10px] text-emerald-700 dark:text-emerald-400">
                    <CheckCircle2 className="h-3 w-3" />
                    Built-in active
                  </span>
                )}
                {!isConnected && (
                  <span className="select-none rounded-full border border-border px-2 py-0.5 text-[10px] text-muted-foreground">
                    Not set
                  </span>
                )}
              </div>
              <p className="truncate text-[11px] text-muted-foreground">
                {meta.role}
              </p>
            </div>
          </div>

          {hasUserProvidedKey && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={isBusy}
              onClick={() => void handleDelete(meta.id)}
              className="h-7 gap-1 px-2 text-[11px] text-destructive hover:bg-destructive/10 hover:text-destructive"
            >
              <Trash2 className="h-3 w-3" />
              Remove
            </Button>
          )}
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <Input
            type="password"
            value={draftVal}
            onChange={(e) =>
              setDrafts((prev) => ({ ...prev, [meta.id]: e.target.value }))
            }
            onCopy={blockSecretExtraction}
            onCut={blockSecretExtraction}
            onContextMenu={blockSecretExtraction}
            onDragStart={blockSecretExtraction}
            autoComplete="new-password"
            spellCheck={false}
            data-1p-ignore="true"
            data-lpignore="true"
            placeholder={
              hasUserProvidedKey
                ? 'Paste new key to rotate (write-only)…'
                : hasDemo
                  ? 'Optional personal key override (hidden)…'
                  : meta.placeholder
            }
            className="h-8 flex-1 select-none text-xs"
          />

          <div className="flex items-center gap-1.5 shrink-0">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={
                testingProvider === meta.id ||
                (!hasDraft && !hasUserProvidedKey)
              }
              onClick={() => void handleTest(meta.id)}
              className="h-8 flex-1 sm:flex-none gap-1 px-2.5 text-[11px]"
              title={
                !hasDraft && !hasUserProvidedKey && hasDemo
                  ? 'Enter your own key to test a custom credential'
                  : 'Validate your API key'
              }
            >
              {testingProvider === meta.id ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Zap className="h-3.5 w-3.5" />
              )}
              Test
            </Button>
            <Button
              type="button"
              size="sm"
              disabled={isBusy || !hasDraft}
              onClick={() => void handleSave(meta.id)}
              className="h-8 flex-1 sm:flex-none px-3 text-[11px]"
            >
              {storageMode === 'session' ? 'Use' : 'Save'}
            </Button>
          </div>
        </div>

        <p className="text-[10px] text-muted-foreground/90">{meta.docsNote}</p>
      </div>
    );
  }

  return (
    <Dialog open={isOpen} onOpenChange={handleDialogOpenChange}>
      <DialogContent className="w-[calc(100vw-1.5rem)] max-w-none sm:max-w-2xl md:max-w-3xl lg:max-w-5xl max-h-[90dvh] flex flex-col overflow-hidden p-0 gap-0">
        <DialogHeader className="shrink-0 border-b border-border/70 px-4 py-4 sm:px-6">
          <div className="flex flex-wrap items-center justify-between gap-2 pr-8">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-foreground text-background">
                <KeyRound className="h-4 w-4" />
              </div>
              <div>
                <DialogTitle className="text-sm font-semibold">
                  BYOK API Key Vault
                </DialogTitle>
                <DialogDescription className="text-[11px]">
                  Write-only inputs — keys are never displayed, never copyable, and never returned by the server.
                </DialogDescription>
              </div>
            </div>

            <span className="inline-flex select-none items-center gap-1.5 rounded-full border border-border bg-muted/50 px-2.5 py-1 text-[10px] tabular-nums">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
              {activeCount}/{PROVIDER_META.length} ready
            </span>
          </div>
        </DialogHeader>

        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-5">
          {((demoTokenQuota && hasBuiltInDemoLlm) ||
            (demoLlamaParseQuota && hasBuiltInDemoLlamaParse)) && (
            <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
              {demoTokenQuota && hasBuiltInDemoLlm && (
                <div
                  className={`flex flex-col gap-2 rounded-xl border p-3.5 text-xs ${
                    isDemoQuotaExhausted
                      ? 'border-destructive/50 bg-destructive/10'
                      : demoQuotaPct >= 80
                        ? 'border-amber-500/50 bg-amber-500/10'
                        : 'border-border/75 bg-muted/30'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-medium text-foreground">
                      {isDemoQuotaExhausted
                        ? 'Free AI chat limit reached'
                        : 'Free AI chat tokens'}
                    </span>
                    <span className="shrink-0 whitespace-nowrap font-mono text-[11px] tabular-nums text-muted-foreground">
                      {demoTokenQuota.used.toLocaleString()} /{' '}
                      {demoTokenQuota.limit.toLocaleString()} ({demoQuotaPct}%)
                    </span>
                  </div>
                  <Progress value={demoQuotaPct} className="h-1.5" />
                  <p className="text-[11px] leading-relaxed text-muted-foreground">
                    Shared demo quota across all chats. Add your own Gemini,
                    OpenAI, or Anthropic key below for unlimited chats.
                  </p>
                </div>
              )}

              {demoLlamaParseQuota && hasBuiltInDemoLlamaParse && (
                <div
                  className={`flex flex-col gap-2 rounded-xl border p-3.5 text-xs ${
                    isLlamaQuotaExhausted
                      ? 'border-amber-500/50 bg-amber-500/10'
                      : 'border-border/75 bg-muted/30'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-medium text-foreground">
                      {isLlamaQuotaExhausted
                        ? 'Free LlamaParse limit reached'
                        : 'Free LlamaParse credits'}
                    </span>
                    <span className="shrink-0 whitespace-nowrap font-mono text-[11px] tabular-nums text-muted-foreground">
                      {demoLlamaParseQuota.used.toLocaleString()} /{' '}
                      {demoLlamaParseQuota.limit.toLocaleString()} ·{' '}
                      {llamaPagesUsed}/{llamaPagesLimit}p
                    </span>
                  </div>
                  <Progress value={llamaQuotaPct} className="h-1.5" />
                  <p className="text-[11px] leading-relaxed text-muted-foreground">
                    {demoLlamaParseQuota.creditsPerPage} credits/page. Falls
                    back to the free local parser when exhausted—or add your own
                    LlamaParse key below.
                  </p>
                </div>
              )}
            </div>
          )}

          {/* Storage Mode Switcher */}
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between rounded-xl border border-border/75 bg-muted/35 p-3 text-xs">
            <div className="flex items-center gap-2 text-muted-foreground">
              <Lock className="h-3.5 w-3.5 shrink-0 text-foreground" />
              <span className="text-[11px]">
                Storage mode for your personal keys:
              </span>
            </div>

            <div className="inline-flex w-full sm:w-auto rounded-lg border border-border/80 bg-background p-0.5">
              <button
                type="button"
                onClick={() => setStorageMode('encrypted')}
                className={`flex-1 sm:flex-none rounded-md px-3 py-1.5 text-[11px] transition-colors ${
                  storageMode === 'encrypted'
                    ? 'bg-foreground text-background font-medium'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                Encrypted (AES-256-GCM)
              </button>
              <button
                type="button"
                onClick={() => setStorageMode('session')}
                className={`flex-1 sm:flex-none rounded-md px-3 py-1.5 text-[11px] transition-colors ${
                  storageMode === 'session'
                    ? 'bg-foreground text-background font-medium'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                Session-Only (RAM)
              </button>
            </div>
          </div>

          {/* Balanced Provider Sections */}
          <div className="space-y-5">
            {/* Section 1: AI Model Providers (2-up + full-width OpenAI) */}
            <div className="space-y-2.5">
              <p className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">
                AI Model Providers
              </p>
              <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                {llmProviders.map((meta, idx) =>
                  renderProviderCard(
                    meta,
                    idx === llmProviders.length - 1 &&
                      llmProviders.length % 2 === 1
                      ? 'lg:col-span-2'
                      : ''
                  )
                )}
              </div>
            </div>

            {/* Section 2: Parsing & Voice Pipeline (2-up symmetric) */}
            <div className="space-y-2.5">
              <p className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">
                Parsing &amp; Voice Pipeline
              </p>
              <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
                {pipelineProviders.map((meta) => renderProviderCard(meta))}
              </div>
            </div>

            {/* Section 3: Flat Full-Width Write-Only Credential Protection */}
            <div className="rounded-xl border border-border/75 bg-muted/25 px-4 py-3 space-y-2">
              <div className="flex items-center gap-2 text-xs font-medium text-foreground">
                <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                <span>Write-Only Credential Protection</span>
              </div>
              <div className="grid grid-cols-1 gap-x-5 gap-y-1.5 text-[11px] leading-snug text-muted-foreground sm:grid-cols-2 lg:grid-cols-4">
                <p>• Masked inputs; copy, cut, and reveal are disabled.</p>
                <p>• AES-256-GCM encrypted &amp; isolated via Postgres RLS.</p>
                <p>• Session-only keys live in RAM &amp; clear on tab close.</p>
                <p>• Server defaults never leave the backend.</p>
              </div>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
