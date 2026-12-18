'use client';

import { useId, useState } from 'react';
import { Check, Copy, Loader2, Plug, RotateCcw } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useAccessKeys } from '@/hooks/use-access-keys';
import type { AccessKey, AccessKeyScope } from '@/lib/api/access-keys.api';
import { cn } from '@/lib/utils';

interface AccessKeysPanelProps {
  /** Documents the user can limit a key to. */
  documents: ReadonlyArray<{ id: string; title: string }>;
}

const SCOPE_LABELS: Record<AccessKeyScope, { label: string; hint: string }> = {
  read: { label: 'Search', hint: 'List documents and find passages' },
  ask: { label: 'Ask', hint: 'Get written answers with citations' },
};

const API_PLACEHOLDER = 'https://YOUR-API-HOST/v1';
const MCP_PLACEHOLDER = 'https://YOUR-API-HOST/mcp';

function formatDate(value: string | null): string {
  if (!value) return 'never';
  return new Date(value).toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <Button
      type="button"
      size="sm"
      variant="outline"
      className="h-11 shrink-0 rounded-lg border-line2 bg-card px-[11px] text-[13px] font-medium sm:h-8"
      onClick={() => {
        void navigator.clipboard.writeText(text).then(
          () => {
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1500);
          },
          () => toast.error('Could not copy. Select the text and copy it yourself.')
        );
      }}
    >
      {copied ? <Check aria-hidden="true" className="mr-1.5 size-3.5" /> : <Copy aria-hidden="true" className="mr-1.5 size-3.5" />}
      {copied ? 'Copied' : label}
    </Button>
  );
}

function Snippet({ title, text }: { title: string; text: string }) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[13px] font-medium">{title}</span>
        <CopyButton text={text} label="Copy" />
      </div>
      <pre className="overflow-x-auto rounded-[10px] border border-line2 bg-sunk px-3 py-2.5 font-mono text-[12px] leading-relaxed whitespace-pre">
        {text}
      </pre>
    </div>
  );
}

function curlExample(apiBase: string, key: string): string {
  return [
    `curl ${apiBase}/answers \\`,
    `  -H "Authorization: Bearer ${key}" \\`,
    `  -H "Content-Type: application/json" \\`,
    `  -d '{"question": "What does the contract say about renewal?"}'`,
  ].join('\n');
}

function mcpExample(mcpUrl: string, key: string): string {
  return JSON.stringify(
    {
      mcpServers: {
        groundly: {
          type: 'http',
          url: mcpUrl,
          headers: { Authorization: `Bearer ${key}` },
        },
      },
    },
    null,
    2
  );
}

/**
 * Access keys let other apps and AI assistants use Groundly: the /v1 API and
 * the MCP server. Unlike the model keys under API keys, these are keys that
 * Groundly issues.
 */
export function AccessKeysPanel({ documents }: AccessKeysPanelProps) {
  const { list, create, revoke } = useAccessKeys(true);
  const nameId = useId();

  const [name, setName] = useState('');
  const [scopes, setScopes] = useState<Set<AccessKeyScope>>(() => new Set(['read', 'ask']));
  const [limitDocuments, setLimitDocuments] = useState(false);
  const [chosenDocs, setChosenDocs] = useState<Set<string>>(() => new Set());
  const [newKey, setNewKey] = useState<string | null>(null);
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);

  const apiBase = list.data?.endpoints.api ?? API_PLACEHOLDER;
  const mcpUrl = list.data?.endpoints.mcp ?? MCP_PLACEHOLDER;
  const canCreate =
    name.trim().length > 0 && scopes.size > 0 && (!limitDocuments || chosenDocs.size > 0) && !create.isPending;

  const toggleScope = (scope: AccessKeyScope) =>
    setScopes((current) => {
      const next = new Set(current);
      if (next.has(scope)) next.delete(scope);
      else next.add(scope);
      return next;
    });

  const toggleDoc = (id: string) =>
    setChosenDocs((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  async function handleCreate(): Promise<void> {
    try {
      const created = await create.mutateAsync({
        name: name.trim(),
        scopes: [...scopes],
        documentIds: limitDocuments ? [...chosenDocs] : null,
      });
      setNewKey(created.key);
      setName('');
      setLimitDocuments(false);
      setChosenDocs(new Set());
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not create the access key.');
    }
  }

  async function handleRevoke(key: AccessKey): Promise<void> {
    try {
      await revoke.mutateAsync(key.id);
      setConfirmRevokeId(null);
      toast.success(`"${key.name}" can no longer reach Groundly.`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not revoke the access key.');
    }
  }

  return (
    <div className="space-y-[18px]">
      {newKey && (
        <div role="status" className="space-y-3 rounded-xl border border-line2 bg-card px-3.5 py-3">
          <p className="text-[13.5px]">
            <b className="font-medium">Your new key.</b>{' '}
            <span className="text-muted-foreground">
              Copy it now. Groundly keeps only a fingerprint, so it can&apos;t be shown again.
            </span>
          </p>
          <div className="flex items-center gap-2">
            <code className="min-w-0 flex-1 truncate rounded-[10px] border border-line2 bg-sunk px-3 py-2 font-mono text-[12.5px]">
              {newKey}
            </code>
            <CopyButton text={newKey} label="Copy key" />
          </div>
          <Snippet title="Ask from any app" text={curlExample(apiBase, newKey)} />
          <Snippet title="Add to an MCP client" text={mcpExample(mcpUrl, newKey)} />
          <div className="flex justify-end">
            <Button type="button" size="sm" variant="ghost" className="h-11 text-[13px] sm:h-8" onClick={() => setNewKey(null)}>
              I&apos;ve saved it
            </Button>
          </div>
        </div>
      )}

      <form
        className="space-y-3 rounded-xl border border-line px-3.5 py-3"
        onSubmit={(event) => {
          event.preventDefault();
          if (canCreate) void handleCreate();
        }}
      >
        <div className="space-y-1.5">
          <label htmlFor={nameId} className="text-[13px] text-muted-foreground">
            Name, so you know which app uses it
          </label>
          <Input
            id={nameId}
            value={name}
            maxLength={60}
            placeholder="e.g. Claude Desktop, Zapier, my script"
            onChange={(event) => setName(event.target.value)}
            className="h-[42px] rounded-[10px] border-line2 bg-background px-3 text-base"
          />
        </div>

        <fieldset className="space-y-1.5">
          <legend className="mb-1.5 text-[13px] text-muted-foreground">What it may do</legend>
          <div className="flex flex-wrap gap-2">
            {(Object.keys(SCOPE_LABELS) as AccessKeyScope[]).map((scope) => (
              <button
                key={scope}
                type="button"
                aria-pressed={scopes.has(scope)}
                onClick={() => toggleScope(scope)}
                className={cn(
                  'flex min-h-11 flex-col items-start rounded-[10px] border px-3 py-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring/60 sm:min-h-0',
                  scopes.has(scope) ? 'border-foreground bg-card' : 'border-line2 text-muted-foreground'
                )}
              >
                <span className="text-[13px] font-medium">{SCOPE_LABELS[scope].label}</span>
                <span className="text-[12px] text-faint">{SCOPE_LABELS[scope].hint}</span>
              </button>
            ))}
          </div>
        </fieldset>

        <fieldset className="space-y-1.5">
          <legend className="mb-1.5 text-[13px] text-muted-foreground">Which documents</legend>
          <div className="inline-flex gap-0.5 rounded-[10px] bg-sunk p-[3px]">
            {[
              { value: false, label: 'All documents' },
              { value: true, label: 'Only some' },
            ].map((option) => (
              <button
                key={option.label}
                type="button"
                aria-pressed={limitDocuments === option.value}
                onClick={() => setLimitDocuments(option.value)}
                className="h-11 rounded-[7px] px-3 text-[13px] text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/60 aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:shadow-[0_1px_2px_rgb(0_0_0/.12)] sm:h-7"
              >
                {option.label}
              </button>
            ))}
          </div>
          {limitDocuments &&
            (documents.length === 0 ? (
              <p className="text-[13px] text-muted-foreground">Upload a document first.</p>
            ) : (
              <ul className="max-h-44 overflow-y-auto rounded-[10px] border border-line2" aria-label="Documents this key may use">
                {documents.map((doc) => (
                  <li key={doc.id}>
                    <label className="flex min-h-11 cursor-pointer items-center gap-2.5 px-3 py-1.5 text-[13px] hover:bg-sunk sm:min-h-9">
                      <input
                        type="checkbox"
                        checked={chosenDocs.has(doc.id)}
                        onChange={() => toggleDoc(doc.id)}
                        className="size-4 accent-foreground"
                      />
                      <span className="min-w-0 truncate">{doc.title}</span>
                    </label>
                  </li>
                ))}
              </ul>
            ))}
          {limitDocuments && (
            <p className="text-[12px] text-faint">
              A key limited to some documents can&apos;t continue earlier chats, since those may quote other documents.
            </p>
          )}
        </fieldset>

        <div className="flex justify-end">
          <Button type="submit" size="sm" disabled={!canCreate} className="h-11 rounded-lg px-[11px] text-[13px] font-medium sm:h-8">
            {create.isPending && <Loader2 aria-hidden="true" className="mr-1.5 size-3.5 animate-spin motion-reduce:animate-none" />}
            Create key
          </Button>
        </div>
      </form>

      {list.isPending ? (
        <div role="status" className="flex items-center justify-center gap-2 py-6 text-xs text-muted-foreground">
          <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" />
          Loading your access keys…
        </div>
      ) : list.isError ? (
        <div role="alert" className="flex flex-col items-center gap-3 py-6 text-center">
          <p className="font-prose text-[13px] text-muted-foreground">Your access keys could not be loaded.</p>
          <Button type="button" size="sm" variant="outline" onClick={() => void list.refetch()} className="h-11 sm:h-8">
            <RotateCcw className="mr-1.5 size-3.5" />
            Try again
          </Button>
        </div>
      ) : list.data.keys.length === 0 ? (
        <p className="py-4 text-center font-prose text-[13px] text-muted-foreground">No access keys yet.</p>
      ) : (
        <ul aria-label="Access keys">
          {list.data.keys.map((key) => (
            <li
              key={key.id}
              className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 border-b border-line py-3 max-sm:grid-cols-1"
            >
              <div className="min-w-0">
                <b className="block truncate font-medium">{key.name}</b>
                <small className="block text-[13px] text-faint">
                  <code className="font-mono">{key.keyPrefix}…</code>
                  {' · '}
                  {key.scopes.map((scope) => SCOPE_LABELS[scope].label).join(' and ')}
                  {' · '}
                  {key.documentIds
                    ? `${key.documentIds.length} ${key.documentIds.length === 1 ? 'document' : 'documents'}`
                    : 'all documents'}
                  {' · '}
                  last used {formatDate(key.lastUsedAt)}
                </small>
              </div>
              {confirmRevokeId === key.id ? (
                <div className="flex gap-2">
                  <Button type="button" size="sm" variant="ghost" className="h-11 text-[13px] sm:h-8" onClick={() => setConfirmRevokeId(null)}>
                    Keep
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="destructive"
                    disabled={revoke.isPending}
                    className="h-11 text-[13px] sm:h-8"
                    onClick={() => void handleRevoke(key)}
                  >
                    Revoke now
                  </Button>
                </div>
              ) : (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-11 rounded-lg px-[11px] text-[13px] font-medium text-destructive hover:text-destructive sm:h-8"
                  onClick={() => setConfirmRevokeId(key.id)}
                >
                  Revoke
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}

      <div className="flex gap-2.5 rounded-xl bg-sunk px-3.5 py-3 text-[13.5px] text-muted-foreground">
        <Plug aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <p>
          Answers asked with a key use your own model keys (or your free allowance) and show up in your chat history.
          {list.data?.endpoints.mcpOAuth
            ? ' MCP clients that support sign-in can also connect to the MCP address without a key.'
            : ''}{' '}
          API: <code className="font-mono text-[12.5px]">{apiBase}</code> · MCP:{' '}
          <code className="font-mono text-[12.5px]">{mcpUrl}</code>
        </p>
      </div>
    </div>
  );
}
