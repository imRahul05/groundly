'use client';

import { useState } from 'react';
import {
  CheckCircle2,
  KeyRound,
  Loader2,
  Lock,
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
import { ProviderLogo } from '@/components/ai-elements/provider-logo';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';

interface ProviderMeta {
  id: KeyProvider;
  llmProvider?: LlmProvider;
  label: string;
  role: string;
  placeholder: string;
  docsNote: string;
}

function summarizeModels(provider: LlmProvider): string {
  return getModelsByProvider(provider)
    .map((m) => m.shortLabel)
    .join(', ');
}

const PROVIDER_META: readonly ProviderMeta[] = [
  {
    id: KEY_PROVIDERS.GOOGLE,
    llmProvider: LLM_PROVIDERS.GOOGLE,
    label: 'Google Gemini',
    role: `${summarizeModels(LLM_PROVIDERS.GOOGLE)} + 1536-dim Embeddings`,
    placeholder: 'AIzaSy...',
    docsNote: 'Get a key at aistudio.google.com (free tier eligible)',
  },
  {
    id: KEY_PROVIDERS.ANTHROPIC,
    llmProvider: LLM_PROVIDERS.ANTHROPIC,
    label: 'Anthropic Claude',
    role: `${summarizeModels(LLM_PROVIDERS.ANTHROPIC)} + Adaptive Thinking`,
    placeholder: 'sk-ant-...',
    docsNote: 'Uses Google or OpenAI key for embeddings',
  },
  {
    id: KEY_PROVIDERS.OPENAI,
    llmProvider: LLM_PROVIDERS.OPENAI,
    label: 'OpenAI',
    role: `${summarizeModels(LLM_PROVIDERS.OPENAI)} + 1536-dim Embeddings`,
    placeholder: 'sk-proj-...',
    docsNote: 'Full reasoning effort control (Off to Max)',
  },
  {
    id: KEY_PROVIDERS.LLAMAPARSE,
    label: 'LlamaParse (Optional)',
    role: 'High-fidelity PDF table extraction (10k credits/mo free)',
    placeholder: 'llx-...',
    docsNote: 'Auto-falls back to built-in local PDF parser when unset',
  },
  {
    id: KEY_PROVIDERS.DEEPGRAM,
    label: 'Deepgram STT (Optional)',
    role: `Voice-to-text ${STT_MODEL_IDS.DEEPGRAM} ($200 free credits)`,
    placeholder: 'dg-...',
    docsNote: 'Auto-falls back to Browser Speech API when unset',
  },
];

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
  const [storageMode, setStorageMode] = useState<'encrypted' | 'session'>('encrypted');
  const [drafts, setDrafts] = useState<Partial<Record<KeyProvider, string>>>({});
  const [testingProvider, setTestingProvider] = useState<KeyProvider | null>(null);

  const statusMap = new Map(keys.map((k) => [k.provider, k]));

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
        toast.success(`${provider} key stored in tab memory only (zero DB persistence).`);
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

  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[88vh] overflow-y-auto">
        <DialogHeader>
          <div className="flex items-center gap-2">
            <KeyRound className="h-5 w-5" />
            <DialogTitle>BYOK API Key Vault</DialogTitle>
          </div>
          <DialogDescription className="text-xs leading-relaxed">
            Bring your own keys — never logged, never returned in plaintext, and
            permanently deletable in one click. Choose encrypted DB storage or
            zero-persistence session memory.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/70 bg-muted/40 p-2.5 text-xs">
          <div className="flex items-center gap-2 text-muted-foreground">
            <Lock className="h-3.5 w-3.5 text-foreground" />
            <span>Storage mode for newly added keys:</span>
          </div>
          <Tabs
            value={storageMode}
            onValueChange={(v) => setStorageMode(v as 'encrypted' | 'session')}
          >
            <TabsList className="h-7">
              <TabsTrigger value="encrypted" className="text-[11px] px-2.5">
                Encrypted (AES-256-GCM)
              </TabsTrigger>
              <TabsTrigger value="session" className="text-[11px] px-2.5">
                Session-Only (Memory)
              </TabsTrigger>
            </TabsList>
          </Tabs>
        </div>

        <div className="space-y-3 pt-1">
          {PROVIDER_META.map((meta) => {
            const status = statusMap.get(meta.id);
            const hasSession = Boolean(sessionKeys[meta.id]);
            const hasSaved = Boolean(status?.hasUserKey);
            const hasDemo = Boolean(status?.hasServerDemoKey);
            const draftVal = drafts[meta.id] ?? '';

            return (
              <div
                key={meta.id}
                className="rounded-xl border border-border/80 bg-card p-3.5 space-y-2.5"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      {meta.llmProvider && (
                        <ProviderLogo
                          provider={meta.llmProvider}
                          className="h-4 w-4 text-foreground/85"
                        />
                      )}
                      <span className="text-sm font-semibold">{meta.label}</span>
                      {hasSession && (
                        <Badge variant="default" className="font-mono text-[10px]">
                          Session active
                        </Badge>
                      )}
                      {hasSaved && !hasSession && (
                        <Badge variant="secondary" className="gap-1 font-mono text-[10px]">
                          <ShieldCheck className="h-3 w-3 text-emerald-600" />
                          {status?.keyHint}
                        </Badge>
                      )}
                      {!hasSaved && !hasSession && hasDemo && (
                        <Badge variant="outline" className="gap-1 font-mono text-[10px] text-emerald-700 dark:text-emerald-400">
                          <CheckCircle2 className="h-3 w-3" />
                          Demo key ready
                        </Badge>
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground">{meta.role}</p>
                  </div>

                  {(hasSaved || hasSession) && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={isBusy}
                      onClick={() => void handleDelete(meta.id)}
                      className="h-7 gap-1 px-2 text-xs text-destructive hover:bg-destructive/10 hover:text-destructive"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Delete key
                    </Button>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <Input
                    type="password"
                    value={draftVal}
                    onChange={(e) =>
                      setDrafts((prev) => ({ ...prev, [meta.id]: e.target.value }))
                    }
                    placeholder={
                      hasSaved
                        ? 'Enter new key to rotate…'
                        : meta.placeholder
                    }
                    className="h-8 font-mono text-xs"
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={
                      testingProvider === meta.id ||
                      (!draftVal && !hasSaved && !hasSession && !hasDemo)
                    }
                    onClick={() => void handleTest(meta.id)}
                    className="h-8 shrink-0 gap-1 text-xs"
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
                    className="h-8 shrink-0 text-xs"
                  >
                    {storageMode === 'session' ? 'Use in session' : 'Save'}
                  </Button>
                </div>

                <p className="text-[11px] text-muted-foreground">
                  {meta.docsNote}
                </p>
              </div>
            );
          })}
        </div>
      </DialogContent>
    </Dialog>
  );
}
