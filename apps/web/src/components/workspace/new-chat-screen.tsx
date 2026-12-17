'use client';

import { useRef, type ReactNode } from 'react';
import { Check, FileText, Loader2, Upload } from 'lucide-react';
import { DOCUMENT_STATUSES, type DocumentItem } from '@groundly/shared';
import { Button } from '@/components/ui/button';
import { FileIcon } from '@/components/documents/file-icon';
import { UPLOAD_ACCEPT, useDocumentUpload } from '@/hooks/use-document-upload';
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
  /** The shared key can answer, so no key of their own is needed. */
  isFreeKeyReady: boolean;
}

const MAX_DOCUMENT_CARDS = 6;
const MAX_STARTERS = 4;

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

function describeLibrary(ready: number): string {
  if (ready === 0) {
    return 'Upload a document to start. Every answer links to the page it came from.';
  }
  return `Ask anything about your ${ready} ready ${ready === 1 ? 'document' : 'documents'}. Every claim links to the page it came from.`;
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
  isFreeKeyReady,
}: NewChatScreenProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const { uploadFiles, isUploading } = useDocumentUpload();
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

  const starters = readyDocuments
    .map((doc) => ({ doc, question: doc.activeVersion?.suggestedQuestions[0] }))
    .filter((item): item is { doc: DocumentItem; question: string } => Boolean(item.question))
    .slice(0, MAX_STARTERS);

  return (
    <div className="animate-groundly-fade mx-auto flex w-full min-w-0 max-w-[760px] flex-col gap-[22px] px-0 py-8 sm:pt-[clamp(20px,8vh,90px)]">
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
      <h1
        className="text-[clamp(30px,4vw,40px)] leading-[1.08] font-semibold tracking-[-0.02em]"
        suppressHydrationWarning
      >
        {firstName ? `${greeting}, ${firstName}` : greeting}
      </h1>
      <p className="-mt-3 text-muted-foreground">
        {describeLibrary(readyDocuments.length)}
      </p>

      <div className="flex flex-wrap gap-2.5">
        <Chip>Signed in</Chip>
        {isFreeKeyReady && <Chip>Free key ready</Chip>}
        {readyDocuments.length > 0 && (
          <Chip>
            {readyDocuments.length} {readyDocuments.length === 1 ? 'document' : 'documents'} ready
          </Chip>
        )}
        {processingCount > 0 && <Chip isPending>{processingCount} still being read</Chip>}
      </div>

      {readyDocuments.length > 0 && (
        <>
          <p className="-mb-3 text-[12.5px] text-faint">Ask about one document</p>
          <ul className="flex gap-2 overflow-x-auto pb-0.5">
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
                      'flex min-h-11 max-w-[260px] items-center gap-2.5 rounded-xl border py-2 pr-3 pl-2 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/60',
                      isSelected ? 'border-foreground bg-sunk' : 'border-line hover:border-line2'
                    )}
                  >
                    <FileIcon filename={doc.canonicalFilename} small />
                    <span className="min-w-0">
                      <b className="block truncate text-[13.5px] font-medium">{doc.title}</b>
                      <small className="text-xs text-faint">
                        {pages > 0 && `${pages} ${pages === 1 ? 'page' : 'pages'} · `}v{doc.activeVersion?.versionNumber}
                      </small>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </>
      )}

      {starters.length > 0 && (
        <>
          <p className="-mb-3 text-[12.5px] text-faint">Or try one of these</p>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {starters.map(({ doc, question }) => (
              <button
                key={doc.id}
                type="button"
                disabled={isDisabled}
                onClick={() => onAsk(question)}
                className="min-h-11 rounded-[14px] border border-line bg-card px-4 py-3.5 text-left transition-colors outline-none hover:border-line2 focus-visible:ring-2 focus-visible:ring-ring/60 disabled:opacity-60"
              >
                <small className="mb-1.5 flex items-center gap-1.5 text-[12.5px] text-faint">
                  <FileText aria-hidden="true" className="size-3.5 shrink-0" />
                  <span className="truncate">{doc.title}</span>
                </small>
                {question}
              </button>
            ))}
          </div>
        </>
      )}

      <div>
        <Button
          type="button"
          variant={readyDocuments.length === 0 ? 'default' : 'outline'}
          onClick={() => fileInputRef.current?.click()}
          className="h-11 gap-2 rounded-[10px] border-line2 text-sm sm:h-10"
        >
          {isUploading ? (
            <Loader2 className="size-4 animate-spin motion-reduce:animate-none" />
          ) : (
            <Upload className="size-4" />
          )}
          {readyDocuments.length === 0 ? 'Upload your first document' : 'Upload a document'}
        </Button>
      </div>
    </div>
  );
}

function Chip({ children, isPending = false }: { children: ReactNode; isPending?: boolean }) {
  return (
    <span className="flex items-center gap-2 rounded-full bg-sunk py-2 pr-3 pl-2 text-[13.5px] text-muted-foreground">
      <span aria-hidden="true" className="grid size-[22px] place-items-center rounded-full border border-line2 bg-card text-foreground">
        {isPending ? (
          <Loader2 className="size-3 animate-spin motion-reduce:animate-none" />
        ) : (
          <Check className="size-3" />
        )}
      </span>
      {children}
    </span>
  );
}
