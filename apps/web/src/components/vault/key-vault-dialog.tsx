'use client';

import { useState } from 'react';
import {
  CheckCircle2,
  Eye,
  EyeOff,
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
  type KeyProvider,
  type KeyStatusItem,
  type LlmProvider,
  type TestKeyResponse,
  type UpsertKeyInput,
} from '@verilens/shared';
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

const PROVIDER_META: readonly ProviderMeta[] = [
  {
    id: KEY_PROVIDERS.GOOGLE,
    group: 'llm',
    llmProvider: LLM_PROVIDERS.GOOGLE,
    label: 'Google Gemini',
    role: `${summarizeModels(LLM_PROVIDERS.GOOGLE)} + 1536d Embeddings`,
    placeholder: 'AIzaSy...',
    docsNote: 'aistudio.google.com (free tier eligible)',
  },
  {
    id: KEY_PROVIDERS.ANTHROPIC,
    group: 'llm',
    llmProvider: LLM_PROVIDERS.ANTHROPIC,
    label: 'Anthropic Claude',
    role: `${summarizeModels(LLM_PROVIDERS.ANTHROPIC)}`,
    placeholder: 'sk-ant-...',
    docsNote: 'Adaptive thinking; uses Google or OpenAI for embeddings',
  },
  {
    id: KEY_PROVIDERS.OPENAI,
    group: 'llm',
    llmProvider: LLM_PROVIDERS.OPENAI,
    label: 'OpenAI',
    role: `${summarizeModels(LLM_PROVIDERS.OPENAI)} + 1536d Embeddings`,
    placeholder: 'sk-proj-...',
    docsNote: 'Full reasoning effort control (Off to Max)',
  },
  {
    id: KEY_PROVIDERS.LLAMAPARSE,
    group: 'pipeline',
    label: 'LlamaParse',
    role: 'High-fidelity PDF table extraction',
    placeholder: 'llx-...',
    docsNote: 'Optional — falls back to local PDF parser when unset',
  },
  {
    id: KEY_PROVIDERS.DEEPGRAM,
    group: 'pipeline',
    label: 'Deepgram STT',
    role: `Voice dictation (${STT_MODEL_IDS.DEEPGRAM})`,
    placeholder: 'dg-...',
    docsNote: 'Optional — falls back to Browser Speech API when unset',
  },
] as const;

interface KeyVaultDialogProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  keys: KeyStatusItem[];
  sessionKeys: Partial<Record<KeyProvider, string>>;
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
  sessionKeys,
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
  const [revealed, setRevealed] = useState<
    Partial<Record<KeyProvider, boolean>>
  >({});
  const [testingProvider, setTestingProvider] = useState<KeyProvider | null>(
    null
  );

  const statusMap = new Map(keys.map((k) => [k.provider, k]));

  const activeCount = PROVIDER_META.filter((meta) => {
    const status = statusMap.get(meta.id);
    return Boolean(
      sessionKeys[meta.id] || status?.hasUserKey || status?.hasServerDemoKey
    );
  }).length;

  const llmProviders = PROVIDER_META.filter((m) => m.group === 'llm');
  const pipelineProviders = PROVIDER_META.filter((m) => m.group === 'pipeline');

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

  function renderProviderCard(meta: ProviderMeta) {
    const status = statusMap.get(meta.id);
    const hasSession = Boolean(sessionKeys[meta.id]);
    const hasSaved = Boolean(status?.hasUserKey);
    const hasDemo = Boolean(status?.hasServerDemoKey);
    const isConnected = hasSession || hasSaved || hasDemo;
    const draftVal = drafts[meta.id] ?? '';
    const isRevealed = Boolean(revealed[meta.id]);

    return (
      <div
        key={meta.id}
        className={`rounded-xl border p-3.5 transition-colors space-y-2.5 ${
          isConnected
            ? 'border-border/90 bg-card'
            : 'border-border/65 bg-muted/20'
        }`}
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
                  <span className="inline-flex items-center gap-1 rounded-full bg-foreground px-2 py-0.5 text-[10px] text-background">
                    Session RAM
                  </span>
                )}
                {hasSaved && !hasSession && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 text-[10px] text-emerald-700 dark:text-emerald-400">
                    <ShieldCheck className="h-3 w-3" />
                    {status?.keyHint}
                  </span>
                )}
                {!hasSaved && !hasSession && hasDemo && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/35 bg-emerald-500/10 px-2 py-0.5 text-[10px] text-emerald-700 dark:text-emerald-400">
                    <CheckCircle2 className="h-3 w-3" />
                    Env key active
                  </span>
                )}
                {!isConnected && (
                  <span className="rounded-full border border-border px-2 py-0.5 text-[10px] text-muted-foreground">
                    Not set
                  </span>
                )}
              </div>
              <p className="truncate text-[11px] text-muted-foreground">
                {meta.role}
              </p>
            </div>
          </div>

          {(hasSaved || hasSession) && (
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

        <div className="flex items-center gap-1.5">
          <div className="relative flex-1">
            <Input
              type={isRevealed ? 'text' : 'password'}
              value={draftVal}
              onChange={(e) =>
                setDrafts((prev) => ({ ...prev, [meta.id]: e.target.value }))
              }
              placeholder={
                hasSaved
                  ? 'Paste new key to rotate…'
                  : hasDemo
                    ? 'Optional override key…'
                    : meta.placeholder
              }
              className="h-8 pr-8 text-xs"
            />
            <button
              type="button"
              onClick={() =>
                setRevealed((prev) => ({
                  ...prev,
                  [meta.id]: !prev[meta.id],
                }))
              }
              className="absolute inset-y-0 right-2 flex items-center text-muted-foreground hover:text-foreground"
              aria-label={isRevealed ? 'Hide key' : 'Show key'}
            >
              {isRevealed ? (
                <EyeOff className="h-3.5 w-3.5" />
              ) : (
                <Eye className="h-3.5 w-3.5" />
              )}
            </button>
          </div>

          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={
              testingProvider === meta.id || (!draftVal && !isConnected)
            }
            onClick={() => void handleTest(meta.id)}
            className="h-8 shrink-0 gap-1 px-2.5 text-[11px]"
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
            disabled={isBusy || draftVal.trim().length < 8}
            onClick={() => void handleSave(meta.id)}
            className="h-8 shrink-0 px-3 text-[11px]"
          >
            {storageMode === 'session' ? 'Use' : 'Save'}
          </Button>
        </div>

        <p className="text-[10px] text-muted-foreground/90">{meta.docsNote}</p>
      </div>
    );
  }

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[88vh] overflow-y-auto p-0 gap-0">
        <DialogHeader className="border-b border-border/70 px-5 py-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pr-6">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-foreground text-background">
                <KeyRound className="h-4 w-4" />
              </div>
              <div>
                <DialogTitle className="text-sm font-semibold">
                  BYOK API Key Vault
                </DialogTitle>
                <DialogDescription className="text-[11px]">
                  Never logged, never returned in plaintext, 1-click hard delete.
                </DialogDescription>
              </div>
            </div>

            <span className="inline-flex items-center gap-1.5 rounded-full border border-border bg-muted/50 px-2.5 py-1 text-[10px] tabular-nums">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
              {activeCount}/{PROVIDER_META.length} connected
            </span>
          </div>
        </DialogHeader>

        <div className="space-y-4 p-5">
          {/* Storage Mode Switcher */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border/75 bg-muted/35 p-2.5 text-xs">
            <div className="flex items-center gap-2 text-muted-foreground">
              <Lock className="h-3.5 w-3.5 text-foreground" />
              <span className="text-[11px]">Storage mode:</span>
            </div>

            <div className="inline-flex rounded-lg border border-border/80 bg-background p-0.5">
              <button
                type="button"
                onClick={() => setStorageMode('encrypted')}
                className={`rounded-md px-2.5 py-1 text-[11px] transition-colors ${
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
                className={`rounded-md px-2.5 py-1 text-[11px] transition-colors ${
                  storageMode === 'session'
                    ? 'bg-foreground text-background font-medium'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                Session-Only (RAM)
              </button>
            </div>
          </div>

          {/* Section 1: AI Model Providers */}
          <div className="space-y-2.5">
            <p className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">
              AI Model Providers
            </p>
            <div className="space-y-2.5">
              {llmProviders.map((meta) => renderProviderCard(meta))}
            </div>
          </div>

          {/* Section 2: Parsing & Voice Pipeline */}
          <div className="space-y-2.5">
            <p className="text-[10px] font-semibold uppercase tracking-widest text-muted-foreground">
              Parsing &amp; Voice Pipeline
            </p>
            <div className="space-y-2.5">
              {pipelineProviders.map((meta) => renderProviderCard(meta))}
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
