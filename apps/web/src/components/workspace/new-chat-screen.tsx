'use client';

import { useRef } from 'react';
import { Check, FileText, Loader2, Sparkles, Upload } from 'lucide-react';
import type { DocumentItem } from '@groundly/shared';
import { Button } from '@/components/ui/button';
import { SuggestionsBar } from '@/components/ai-elements/suggestions';
import { UPLOAD_ACCEPT, useDocumentUpload } from '@/hooks/use-document-upload';
import { getStarterQuestions } from '@/lib/ask-next';
import { cn } from '@/lib/utils';

interface NewChatScreenProps {
  readyDocuments: DocumentItem[];
  selectedDocumentIds: string[];
  onToggleDocument: (documentId: string) => void;
  onAsk: (question: string) => void;
  isDisabled: boolean;
}

const MAX_DOCUMENT_CARDS = 6;

/** What a new chat shows: a short promise, documents to ask about, and starter questions. */
export function NewChatScreen({
  readyDocuments,
  selectedDocumentIds,
  onToggleDocument,
  onAsk,
  isDisabled,
}: NewChatScreenProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const { uploadFiles, isUploading } = useDocumentUpload();
  const suggestions = getStarterQuestions(readyDocuments);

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
      <h1 className="mt-5 text-xl font-semibold tracking-tight">
        Ask your documents
      </h1>
      <p className="mt-1.5 max-w-md font-prose text-[13px] leading-relaxed text-muted-foreground">
        Answers come only from your documents, with a source you can open for
        every claim. If it isn&apos;t there, Groundly says so.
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
