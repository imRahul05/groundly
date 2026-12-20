'use client';

import { useState, type ClipboardEvent, type DragEvent, type MouseEvent } from 'react';
import { FileSpreadsheet, Loader2, Lock, Mic } from 'lucide-react';
import { toast } from 'sonner';
import {
  KEY_PROVIDERS,
  LLM_PROVIDERS,
  type KeyProvider,
  type KeyStatusItem,
  type LlmProvider,
  type TestKeyResponse,
  type UpsertKeyInput,
} from '@groundly/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ProviderLogo } from '@/components/ai-elements/provider-logo';
import type { SessionKeyFlags } from '@/lib/session-keys';
import { cn } from '@/lib/utils';

function blockSecretExtraction(
  event: ClipboardEvent<HTMLInputElement> | MouseEvent<HTMLInputElement> | DragEvent<HTMLInputElement>
): void {
  event.preventDefault();
}

interface ProviderMeta {
  id: KeyProvider;
  llmProvider?: LlmProvider;
  label: string;
  role: string;
}

const PROVIDER_META: readonly ProviderMeta[] = [
  {
    id: KEY_PROVIDERS.GOOGLE,
    llmProvider: LLM_PROVIDERS.GOOGLE,
    label: 'Google Gemini',
    role: 'Chat models and embeddings',
  },
  {
    id: KEY_PROVIDERS.ANTHROPIC,
    llmProvider: LLM_PROVIDERS.ANTHROPIC,
    label: 'Anthropic Claude',
    role: 'Chat models',
  },
  {
    id: KEY_PROVIDERS.OPENAI,
    llmProvider: LLM_PROVIDERS.OPENAI,
    label: 'OpenAI',
    role: 'Chat models',
  },
  {
    id: KEY_PROVIDERS.LLAMAPARSE,
    label: 'LlamaParse',
    role: 'Better reading of PDF tables',
  },
  {
    id: KEY_PROVIDERS.DEEPGRAM,
    label: 'Deepgram',
    role: 'Voice dictation',
  },
] as const;

interface KeyVaultPanelProps {
  keys: KeyStatusItem[];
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

/**
 * API keys, one row per provider. A key form opens under its row only when
 * its button is pressed, one at a time. The draft lives in this panel's state,
 * so it is wiped when the form closes, another opens, or the section changes.
 */
export function KeyVaultPanel({
  keys,
  sessionKeyFlags,
  onSaveEncrypted,
  onSaveSessionOnly,
  onDeleteKey,
  onDeleteSessionKey,
  onTestKey,
  isBusy,
}: KeyVaultPanelProps) {
  const [openProvider, setOpenProvider] = useState<KeyProvider | null>(null);
  const [draft, setDraft] = useState('');
  const [storageMode, setStorageMode] = useState<'encrypted' | 'session'>('encrypted');
  const [isSaving, setIsSaving] = useState(false);

  const statusMap = new Map(keys.map((k) => [k.provider, k]));

  function toggleForm(provider: KeyProvider) {
    setDraft('');
    setOpenProvider((current) => (current === provider ? null : provider));
  }

  async function handleTestAndSave(provider: KeyProvider) {
    const rawKey = draft.trim();
    if (rawKey.length < 8) {
      toast.error('Please enter a valid API key.');
      return;
    }
    setIsSaving(true);
    try {
      const result = await onTestKey({ provider, apiKey: rawKey });
      if (!result.isValid) {
        toast.error(result.message);
        return;
      }
      if (storageMode === 'session') {
        onSaveSessionOnly(provider, rawKey);
        toast.success('Key kept in this tab only.');
      } else {
        await onSaveEncrypted({ provider, apiKey: rawKey });
        toast.success('Key tested, encrypted and saved.');
      }
      setDraft('');
      setOpenProvider(null);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'The key could not be saved.');
    } finally {
      setIsSaving(false);
    }
  }

  /** Removes the key in use: the tab's own key first, so a saved one is never lost with it. */
  async function handleRemove(provider: KeyProvider) {
    try {
      if (sessionKeyFlags[provider]) onDeleteSessionKey(provider);
      else await onDeleteKey(provider);
      setDraft('');
      setOpenProvider(null);
      toast.success('Key removed.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'The key could not be removed.');
    }
  }

  return (
    <div>
      {PROVIDER_META.map((meta) => {
        const status = statusMap.get(meta.id);
        const hasSession = Boolean(sessionKeyFlags[meta.id]);
        const hasSaved = Boolean(status?.hasUserKey);
        const hasDemo = Boolean(status?.hasServerDemoKey);
        const hasOwnKey = hasSession || hasSaved;
        const isOpen = openProvider === meta.id;
        const label = hasSession
          ? 'This tab only'
          : hasSaved
            ? 'Saved, encrypted'
            : hasDemo
              ? 'Free starter key'
              : 'Not set';
        const inputId = `key-${meta.id}`;

        return (
          <div
            key={meta.id}
            className="grid grid-cols-[36px_minmax(0,1fr)_auto] items-center gap-3 border-b border-line py-3 max-sm:grid-cols-[36px_minmax(0,1fr)]"
          >
            <span className="grid size-9 place-items-center rounded-[10px] border border-line2 bg-sunk">
              {meta.llmProvider ? (
                <ProviderLogo provider={meta.llmProvider} className="size-[18px]" />
              ) : meta.id === KEY_PROVIDERS.LLAMAPARSE ? (
                <FileSpreadsheet aria-hidden="true" className="size-[18px]" />
              ) : (
                <Mic aria-hidden="true" className="size-[18px]" />
              )}
            </span>
            <div className="min-w-0">
              <b className="block font-medium">{meta.label}</b>
              <small className="text-[13px] text-faint">{meta.role}</small>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2 max-sm:col-span-2 max-sm:justify-between">
              <span
                className={cn(
                  'inline-flex h-6 items-center gap-1.5 rounded-full px-[9px] text-[12.5px] font-medium whitespace-nowrap',
                  label === 'Not set' ? 'bg-sunk text-muted-foreground' : 'bg-sunk text-foreground'
                )}
              >
                {label !== 'Not set' && (
                  <span aria-hidden="true" className="size-[7px] rounded-full bg-current" />
                )}
                {label}
              </span>
              <div className="flex shrink-0 items-center gap-1.5">
                {hasOwnKey && (
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={isBusy || isSaving}
                    aria-label={`Remove ${meta.label} key`}
                    onClick={() => void handleRemove(meta.id)}
                    className="h-11 rounded-lg px-[11px] text-[13px] font-medium text-destructive hover:text-destructive sm:h-8"
                  >
                    Remove
                  </Button>
                )}
                <Button
                  type="button"
                  variant="outline"
                  aria-expanded={isOpen}
                  disabled={isSaving}
                  aria-label={`${hasOwnKey ? 'Replace' : 'Add key for'} ${meta.label}`}
                  onClick={() => toggleForm(meta.id)}
                  className="h-11 rounded-lg border-line2 bg-card px-[11px] text-[13px] font-medium sm:h-8"
                >
                  {hasOwnKey ? 'Replace' : 'Add key'}
                </Button>
              </div>
            </div>

            {isOpen && (
              <form
                className="col-span-full flex flex-col gap-2.5 pt-1.5 pb-1 sm:col-start-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  void handleTestAndSave(meta.id);
                }}
              >
                <label htmlFor={inputId} className="text-[13px] text-muted-foreground">
                  {meta.label} API key
                </label>
                <Input
                  id={inputId}
                  type="password"
                  value={draft}
                  readOnly={isSaving}
                  autoFocus
                  onChange={(e) => setDraft(e.target.value)}
                  onCopy={blockSecretExtraction}
                  onCut={blockSecretExtraction}
                  onContextMenu={blockSecretExtraction}
                  onDragStart={blockSecretExtraction}
                  autoComplete="new-password"
                  spellCheck={false}
                  data-1p-ignore="true"
                  data-lpignore="true"
                  placeholder="Paste your key"
                  className="h-[42px] rounded-[10px] border-line2 bg-background px-3 text-base select-none focus-visible:ring-2 focus-visible:ring-ring/60"
                />
                <div className="flex flex-wrap items-center gap-2">
                  <div
                    role="group"
                    aria-label="Where to keep it"
                    className="inline-flex gap-0.5 rounded-[10px] bg-sunk p-[3px]"
                  >
                    {(
                      [
                        ['encrypted', 'Save encrypted'],
                        ['session', 'This tab only'],
                      ] as const
                    ).map(([mode, text]) => (
                      <button
                        key={mode}
                        type="button"
                        aria-pressed={storageMode === mode}
                        onClick={() => setStorageMode(mode)}
                        className="h-11 rounded-[7px] px-3 text-[13px] text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/60 aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-[0_1px_2px_rgb(0_0_0/.12)] sm:h-7"
                      >
                        {text}
                      </button>
                    ))}
                  </div>
                  <span className="flex-1" />
                  <Button
                    type="button"
                    variant="ghost"
                    disabled={isSaving}
                    onClick={() => toggleForm(meta.id)}
                    className="h-11 rounded-lg px-[11px] text-[13px] font-medium sm:h-8"
                  >
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    disabled={isSaving || isBusy || draft.trim().length < 8}
                    className="h-11 rounded-lg px-[11px] text-[13px] font-medium sm:h-8"
                  >
                    {isSaving && (
                      <Loader2 aria-hidden="true" className="mr-1.5 size-3.5 animate-spin motion-reduce:animate-none" />
                    )}
                    Test and save
                  </Button>
                </div>
              </form>
            )}
          </div>
        );
      })}

      <div className="mt-[18px] flex gap-2.5 rounded-xl bg-sunk px-3.5 py-3 text-[13.5px] text-muted-foreground">
        <Lock aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <p>
          Saved keys are encrypted with AES-256 and only your account can use them. Keys kept in this tab are gone when you close it.
        </p>
      </div>
    </div>
  );
}
