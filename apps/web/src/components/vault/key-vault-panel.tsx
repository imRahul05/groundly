'use client';

import { useState, type ClipboardEvent, type DragEvent, type MouseEvent } from 'react';
import { ExternalLink, FileSpreadsheet, Loader2, Lock, Mic } from 'lucide-react';
import { toast } from 'sonner';
import {
  EXTRA_PROVIDER_IDS,
  KEY_PROVIDERS,
  LLM_PROVIDERS,
  PROVIDER_CATEGORIES,
  PROVIDER_PRESETS,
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
  /** Where to create a key, for providers people may not know yet. */
  keyUrl?: string | null;
  /** A line under the key form about the provider's free tier. */
  freeNote?: string;
  /** Run by the server for everyone; no key form. */
  serverManaged?: boolean;
}

const BUILT_IN_META: readonly ProviderMeta[] = [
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
];

const TOOL_META: readonly ProviderMeta[] = [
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
];

/** Every other chat provider, from the shared presets. */
const EXTRA_META: readonly ProviderMeta[] = EXTRA_PROVIDER_IDS.map((id) => {
  const preset = PROVIDER_PRESETS[id];
  return {
    id,
    llmProvider: id,
    label: preset.label,
    role: preset.role,
    keyUrl: preset.keyUrl,
    ...(preset.freeNote ? { freeNote: preset.freeNote } : {}),
    ...(preset.category === PROVIDER_CATEGORIES.SELF_HOSTED
      ? { serverManaged: true }
      : {}),
  };
});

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

  function renderRow(meta: ProviderMeta) {
        const status = statusMap.get(meta.id);
        const hasSession = Boolean(sessionKeyFlags[meta.id]);
        const hasSaved = Boolean(status?.hasUserKey);
        const hasDemo = Boolean(status?.hasServerDemoKey);
        const hasOwnKey = hasSession || hasSaved;
        const isOpen = openProvider === meta.id;
        const label = meta.serverManaged
          ? 'Set up on this server'
          : hasSession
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
              <div className={cn('flex shrink-0 items-center gap-1.5', meta.serverManaged && 'hidden')}>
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
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <label htmlFor={inputId} className="text-[13px] text-muted-foreground">
                    {meta.label} API key
                  </label>
                  {meta.keyUrl && (
                    <a
                      href={meta.keyUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[12.5px] text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                    >
                      Get a key
                      <ExternalLink aria-hidden="true" className="size-3" />
                    </a>
                  )}
                </div>
                {meta.freeNote && (
                  <p className="text-[12.5px] text-faint">{meta.freeNote}</p>
                )}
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
  }

  const visibleExtra = EXTRA_META.filter(
    (meta) => !meta.serverManaged || statusMap.get(meta.id)?.isServerProvided
  );

  return (
    <div>
      {BUILT_IN_META.map(renderRow)}
      <h3 className="pt-5 pb-1 text-[12px] font-medium tracking-wide text-faint uppercase">
        Open and other models
      </h3>
      <p className="text-[13px] text-muted-foreground">
        Nemotron, DeepSeek, Kimi, Qwen, GLM and more. One OpenRouter key covers hundreds of models. Uploads still need a Google or OpenAI key, or the free starter key, to index documents.
      </p>
      {visibleExtra.map(renderRow)}
      <h3 className="pt-5 pb-1 text-[12px] font-medium tracking-wide text-faint uppercase">
        Reading and voice
      </h3>
      {TOOL_META.map(renderRow)}

      <div className="mt-[18px] flex gap-2.5 rounded-xl bg-sunk px-3.5 py-3 text-[13.5px] text-muted-foreground">
        <Lock aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <p>
          Saved keys are encrypted with AES-256 and only your account can use them. Keys kept in this tab are gone when you close it.
        </p>
      </div>
    </div>
  );
}
