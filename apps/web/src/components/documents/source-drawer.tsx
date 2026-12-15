'use client';

import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { FileText, Info, Layers, MapPin, Table2 } from 'lucide-react';
import { CHUNK_TYPES, type CitationItem } from '@groundly/shared';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/separator';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { cleanSectionPath, stripLeadingSectionHeader } from '@/lib/format';

interface SourceDrawerProps {
  citation: CitationItem | null;
  onClose: () => void;
}

interface MetricCardProps {
  label: string;
  value: string;
  subtext: string;
  tooltip: string;
}

// Theoretical RRF ceiling when a chunk ranks #1 in both semantic & lexical lists (k = 60)
const MAX_RRF_SCORE = 2 / 61;

function isSafeHttpUrl(href: string | undefined): href is string {
  if (!href) return false;
  try {
    const parsed = new URL(href);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function getKeywordTier(lexicalScore: number): string {
  if (lexicalScore >= 0.3) return 'Strong';
  if (lexicalScore >= 0.12) return 'Good';
  if (lexicalScore > 0) return 'Partial';
  return 'None';
}

function getNormalizedRrfPercent(rrfScore: number): number {
  if (!Number.isFinite(rrfScore) || rrfScore <= 0) {
    return 0;
  }
  return Math.min(100, Math.round((rrfScore / MAX_RRF_SCORE) * 100));
}

export function SourceDrawer({ citation, onClose }: SourceDrawerProps) {
  const isTable = citation?.chunkType === CHUNK_TYPES.TABLE;
  const formattedSectionPath = citation
    ? cleanSectionPath(citation.sectionPath)
    : '';
  const cleanedPassage = citation
    ? stripLeadingSectionHeader(citation.content)
    : '';

  const semanticPercent = citation
    ? `${(citation.semanticScore * 100).toFixed(1)}%`
    : '0.0%';
  const keywordTier = citation ? getKeywordTier(citation.lexicalScore) : 'None';
  const overallPercent = citation
    ? `${getNormalizedRrfPercent(citation.rrfScore)}%`
    : '0%';

  return (
    <Sheet open={Boolean(citation)} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="overflow-y-auto p-0 data-[side=right]:w-[92vw] data-[side=right]:sm:max-w-xl data-[side=right]:lg:max-w-2xl">
        {citation && (
          <div className="space-y-5 px-5 py-5 sm:px-6 sm:py-6">
            <SheetHeader className="space-y-2.5 p-0 pr-8 text-left">
              <div className="flex flex-wrap items-center gap-2">
                <Badge className="font-mono text-xs">
                  Source [{citation.index}]
                </Badge>
                <Badge
                  variant="secondary"
                  className="gap-1 font-mono text-[11px]"
                >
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

              <SheetTitle className="break-words text-base leading-snug">
                {citation.documentTitle}
              </SheetTitle>

              <SheetDescription
                className="flex items-start gap-1.5 font-prose text-xs leading-relaxed"
                title={formattedSectionPath}
              >
                <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span className="break-words">{formattedSectionPath}</span>
              </SheetDescription>
            </SheetHeader>

            {citation.rrfScore > 0 ? (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <MetricCard
                label="Meaning Match"
                value={semanticPercent}
                subtext="Semantic similarity"
                tooltip="How closely this passage matches the meaning of your question using vector embeddings (pgvector), even when exact words differ. Compare it between passages of one answer; the scale depends on the embedding model."
              />
              <MetricCard
                label="Keyword Match"
                value={keywordTier}
                subtext={`Score ${citation.lexicalScore.toFixed(3)}`}
                tooltip="How frequently and closely your exact keywords appear in this passage (PostgreSQL full-text search). Higher raw scores mean stronger literal word overlap."
              />
              <MetricCard
                label="Overall Match"
                value={overallPercent}
                subtext={`RRF ${citation.rrfScore.toFixed(4)}`}
                tooltip="Combined ranking score (Reciprocal Rank Fusion, k = 60) merging both Meaning and Keyword search results. 100% means this passage ranked #1 in both searches."
              />
            </div>
            ) : (
              <p className="font-prose text-xs leading-relaxed text-muted-foreground">
                This passage was read as part of your full document set or as
                surrounding context, so it has no search score.
              </p>
            )}

            <Separator />

            <div className="space-y-2.5">
              <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                <Layers className="h-3.5 w-3.5 shrink-0" />
                <span>Verbatim indexed source passage</span>
              </div>

              <div className="rounded-xl border border-border/80 bg-card p-4 sm:p-5 font-prose text-[14px] leading-[1.75] text-foreground/95">
                {cleanedPassage.length === 0 && (
                  <p className="text-muted-foreground">
                    This passage is no longer available because its document or
                    version was deleted.
                  </p>
                )}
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

function MetricCard({ label, value, subtext, tooltip }: MetricCardProps) {
  return (
    <div className="min-w-0 rounded-xl border border-border/75 bg-muted/35 p-3">
      <div className="flex items-center justify-between gap-1.5">
        <span className="truncate font-prose text-[11.5px] font-medium text-muted-foreground">
          {label}
        </span>
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                aria-label={`Explain ${label}`}
                className="inline-flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground/80 transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
              />
            }
          >
            <Info className="h-3.5 w-3.5" />
          </TooltipTrigger>
          <TooltipContent
            side="bottom"
            align="end"
            sideOffset={6}
            className="max-w-64 font-prose text-xs leading-relaxed"
          >
            {tooltip}
          </TooltipContent>
        </Tooltip>
      </div>
      <p className="mt-1 font-mono text-base font-semibold tracking-tight text-foreground">
        {value}
      </p>
      <p className="mt-0.5 truncate font-mono text-[10.5px] text-muted-foreground">
        {subtext}
      </p>
    </div>
  );
}
