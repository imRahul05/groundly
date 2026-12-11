'use client';

import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { FileText, Layers, MapPin, Table2 } from 'lucide-react';
import { CHUNK_TYPES, type CitationItem } from '@verilens/shared';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/separator';
import { cleanSectionPath, stripLeadingSectionHeader } from '@/lib/format';

interface SourceDrawerProps {
  citation: CitationItem | null;
  onClose: () => void;
}

function isSafeHttpUrl(href: string | undefined): href is string {
  if (!href) return false;
  try {
    const parsed = new URL(href);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function SourceDrawer({ citation, onClose }: SourceDrawerProps) {
  const isTable = citation?.chunkType === CHUNK_TYPES.TABLE;
  const formattedSectionPath = citation
    ? cleanSectionPath(citation.sectionPath)
    : '';
  const cleanedPassage = citation
    ? stripLeadingSectionHeader(citation.content)
    : '';

  return (
    <Sheet open={Boolean(citation)} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="w-full sm:max-w-xl overflow-y-auto">
        {citation && (
          <div className="space-y-4">
            <SheetHeader className="space-y-2 text-left">
              <div className="flex flex-wrap items-center gap-2">
                <Badge className="font-mono text-xs">
                  Source [{citation.index}]
                </Badge>
                <Badge variant="secondary" className="gap-1 font-mono text-[11px]">
                  {isTable ? (
                    <Table2 className="h-3 w-3 text-emerald-600" />
                  ) : (
                    <FileText className="h-3 w-3" />
                  )}
                  {isTable ? 'Structured Table' : 'Text Passage'}
                </Badge>
                <Badge variant="outline" className="font-mono text-[11px]">
                  v{citation.versionNumber} · Page {citation.pageNumber}
                </Badge>
              </div>

              <SheetTitle className="text-base leading-snug">
                {citation.documentTitle}
              </SheetTitle>

              <SheetDescription
                className="flex items-center gap-1.5 font-prose text-xs"
                title={formattedSectionPath}
              >
                <MapPin className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">{formattedSectionPath}</span>
              </SheetDescription>
            </SheetHeader>

            <div className="grid grid-cols-3 gap-2 rounded-lg border border-border/70 bg-muted/35 p-3 font-mono text-[11px]">
              <div>
                <p className="text-muted-foreground">Semantic</p>
                <p className="font-semibold text-foreground">
                  {(citation.semanticScore * 100).toFixed(1)}%
                </p>
              </div>
              <div>
                <p className="text-muted-foreground">Lexical</p>
                <p className="font-semibold text-foreground">
                  {citation.lexicalScore.toFixed(3)}
                </p>
              </div>
              <div>
                <p className="text-muted-foreground">RRF Rank</p>
                <p className="font-semibold text-foreground">
                  {citation.rrfScore.toFixed(4)}
                </p>
              </div>
            </div>

            <Separator />

            <div className="space-y-2">
              <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                <Layers className="h-3.5 w-3.5" />
                <span>Verbatim indexed source passage</span>
              </div>

              <div className="rounded-xl border border-border/80 bg-card p-4 font-prose text-[13.5px] leading-[1.7] text-foreground/90">
                <ReactMarkdown
                  remarkPlugins={[remarkGfm]}
                  disallowedElements={['img']}
                  unwrapDisallowed
                  components={{
                    a: ({ href, children }) => {
                      if (!isSafeHttpUrl(href)) {
                        return <span>{children}</span>;
                      }
                      return (
                        <a
                          href={href}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-foreground underline underline-offset-4 hover:opacity-80"
                        >
                          {children}
                        </a>
                      );
                    },
                    table: ({ children }) => (
                      <div className="my-3 overflow-x-auto rounded-lg border border-border/70">
                        <table className="w-full border-collapse text-xs">
                          {children}
                        </table>
                      </div>
                    ),
                    th: ({ children }) => (
                      <th className="border border-border/70 bg-muted/60 px-2.5 py-1.5 text-left font-semibold">
                        {children}
                      </th>
                    ),
                    td: ({ children }) => (
                      <td className="border border-border/70 px-2.5 py-1.5">
                        {children}
                      </td>
                    ),
                    ul: ({ children }) => (
                      <ul className="my-2.5 list-disc space-y-1.5 pl-5">
                        {children}
                      </ul>
                    ),
                    ol: ({ children }) => (
                      <ol className="my-2.5 list-decimal space-y-1.5 pl-5">
                        {children}
                      </ol>
                    ),
                    strong: ({ children }) => (
                      <strong className="font-semibold text-foreground">
                        {children}
                      </strong>
                    ),
                    p: ({ children }) => (
                      <p className="mb-3 last:mb-0 whitespace-pre-wrap">
                        {children}
                      </p>
                    ),
                  }}
                >
                  {cleanedPassage}
                </ReactMarkdown>
              </div>
            </div>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
