'use client';

import { useRef } from 'react';
import { Check, FileText, Loader2, Sparkles, Upload } from 'lucide-react';
import { DOCUMENT_STATUSES, type DocumentItem } from '@groundly/shared';
import { Button } from '@/components/ui/button';
import { SuggestionsBar } from '@/components/ai-elements/suggestions';
import { UPLOAD_ACCEPT, useDocumentUpload } from '@/hooks/use-document-upload';
import { getStarterQuestions } from '@/lib/ask-next';
import { cn } from '@/lib/utils';

interface NewChatScreenProps {
  /** The account's display name; the greeting uses its first word. */
  userName: string;
  documents: DocumentItem[];
  readyDocuments: DocumentItem[];
  selectedDocumentIds: string[];
  onToggleDocument: (documentId: string) => void;
  onAsk: (question: string) => void;
  isDisabled: boolean;
}

const MAX_DOCUMENT_CARDS = 6;

function getGreeting(now: Date): string {
  const hour = now.getHours();
  if (hour < 5) return 'Working late';
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

function getFirstName(name: string): string {
  const first = name.trim().split(/\s+/)[0] ?? '';
  // Accounts without a display name fall back to the email's local part.
  return first.includes('@') ? '' : first;
}

function describeLibrary(ready: number, processing: number): string {
  if (ready === 0 && processing === 0) {
    return 'Upload a document to start. Every answer links to the page it came from.';
  }
  const readyText = `${ready} ${ready === 1 ? 'document is' : 'documents are'} ready`;
  const processingText =
    processing > 0 ? `, ${processing} still being read` : '';
  return `${readyText}${processingText}. Every claim links to the page it came from.`;
}

/** What a new chat shows: a short promise, documents to ask about, and starter questions. */
export function NewChatScreen({
  userName,
  documents,
  readyDocuments,
  selectedDocumentIds,
  onToggleDocument,
  onAsk,
  isDisabled,
}: NewChatScreenProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const { uploadFiles, isUploading } = useDocumentUpload();
  const suggestions = getStarterQuestions(readyDocuments);
  const firstName = getFirstName(userName);
  const greeting = getGreeting(new Date());
  const processingCount = documents.filter((doc) => {
    const status = doc.latestVersion?.status;
    return (
      status !== undefined &&
      status !== DOCUMENT_STATUSES.READY &&
      status !== DOCUMENT_STATUSES.FAILED
    );
  }).length;

  return (
    <div className="animate-groundly-fade flex flex-col items-center py-10 text-center sm:py-16">
      <input
        ref={fileInputRef}
        type="file"
        multiple
        accept={UPLOAD_ACCEPT}
        className="hidden"
        aria-label="Choose files to upload"
        onChange={(event) => {
          void uploadFiles(event.target.files);
          event.target.value = '';
        }}
      />
      <div className="flex size-12 items-center justify-center rounded-2xl border border-border bg-muted/40">
        <Sparkles aria-hidden="true" className="size-5 text-foreground/80" />
      </div>
      <h1
        className="mt-5 text-xl font-semibold tracking-tight"
        suppressHydrationWarning
      >
        {firstName ? `${greeting}, ${firstName}` : greeting}
      </h1>
      <p className="mt-1.5 max-w-md font-prose text-[13px] leading-relaxed text-muted-foreground">
        {describeLibrary(readyDocuments.length, processingCount)} If the answer
        isn&apos;t there, Groundly says so.
      </p>

      {readyDocuments.length > 0 && (
        <div className="mt-8 w-full max-w-2xl min-w-0 text-left">
          <p className="mb-2 font-prose text-[11.5px] text-muted-foreground">
            Ask about one document
          </p>
          <ul className="flex gap-2 overflow-x-auto pb-1">
            {readyDocuments.slice(0, MAX_DOCUMENT_CARDS).map((doc) => {
              const isSelected = selectedDocumentIds.includes(doc.id);
              const pages = doc.activeVersion?.pageCount ?? 0;
              return (
                <li key={doc.id} className="shrink-0">
                  <button
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => onToggleDocument(doc.id)}
                    className={cn(
                      'flex min-h-11 w-56 max-w-[70vw] items-center gap-2.5 rounded-xl border px-3 py-2 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/50',
                      isSelected
                        ? 'border-foreground/50 bg-card'
                        : 'border-border/80 hover:border-foreground/30 hover:bg-card/70'
                    )}
                  >
                    <span
                      className={cn(
                        'flex h-8 w-7 shrink-0 items-center justify-center rounded-md border',
                        isSelected
                          ? 'border-foreground bg-foreground text-background'
                          : 'border-border bg-muted/50 text-muted-foreground'
                      )}
                    >
                      {isSelected ? (
                        <Check aria-hidden="true" className="size-3.5" />
                      ) : (
                        <FileText aria-hidden="true" className="size-3.5" />
                      )}
                    </span>
                    <span className="min-w-0">
                      <span className="block truncate text-xs font-medium">{doc.title}</span>
                      <span className="block font-mono text-[10.5px] text-muted-foreground">
                        v{doc.activeVersion?.versionNumber}
                        {pages > 0 && ` · ${pages} ${pages === 1 ? 'page' : 'pages'}`}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {suggestions.length > 0 && (
        <div className="mt-6 w-full max-w-2xl min-w-0 space-y-2 text-left">
          <p className="font-prose text-[11.5px] text-muted-foreground">
            Suggested from your documents
          </p>
          <SuggestionsBar suggestions={suggestions} onSelect={onAsk} isDisabled={isDisabled} />
        </div>
      )}

      <Button
        type="button"
        variant={readyDocuments.length === 0 ? 'default' : 'outline'}
        onClick={() => fileInputRef.current?.click()}
        className="mt-7 h-11 gap-2 text-xs sm:h-9"
      >
        {isUploading ? (
          <Loader2 className="size-4 animate-spin motion-reduce:animate-none" />
        ) : (
          <Upload className="size-4" />
        )}
        {readyDocuments.length === 0 ? 'Upload your first document' : 'Upload a document'}
      </Button>
    </div>
  );
}
