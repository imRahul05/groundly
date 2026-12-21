'use client';

import { ChevronDown } from 'lucide-react';
import type { CitationItem } from '@groundly/shared';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible';
import { useChunkText } from '@/hooks/use-documents';
import { findMatchingWords } from '@/lib/matching-words';
import { MatchDetails } from './match-details';

interface WhyPassageProps {
  citation: CitationItem;
  /** What the reader asked, to show the words that matched. */
  question: string | null;
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-1.5 text-[13px]">
      <dt className="shrink-0 text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-right break-words text-foreground">{value}</dd>
    </div>
  );
}

/**
 * A quiet card under the cited passage: what the search found about it. A
 * passage that was read as context has no score, and the card says so.
 */
export function WhyPassage({ citation, question }: WhyPassageProps) {
  const hasScore = citation.rrfScore > 0;
  // Saved chats carry only the excerpt; an empty excerpt means the passage is gone.
  const fullText = useChunkText({
    documentId: citation.documentId,
    chunkId: citation.chunkId,
    enabled:
      hasScore &&
      question !== null &&
      citation.content.length === 0 &&
      citation.excerpt.length > 0,
  });
  const words = question
    ? findMatchingWords(question, citation.content || fullText.data || citation.excerpt)
    : [];

  return (
    <div className="my-4 rounded-xl border border-border/80 px-4 py-3 font-prose">
      <h3 className="text-[13px] font-medium text-foreground">Why this passage</h3>
      {hasScore ? (
        <dl className="mt-1 divide-y divide-border/60">
          <Row
            label="Meaning match"
            value={citation.semanticScore.toFixed(2)}
          />
          {words.length > 0 && (
            <Row label="Matching words" value={words.join(', ')} />
          )}
        </dl>
      ) : (
        <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
          This passage was read as part of your full document set or as
          surrounding context, so it has no search score.
        </p>
      )}
      {hasScore && (
        <Collapsible className="mt-1.5">
          <CollapsibleTrigger className="group flex min-h-8 items-center gap-1 rounded-sm text-xs text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none">
            How the match is scored
            <ChevronDown
              aria-hidden="true"
              className="size-3.5 transition-transform group-data-panel-open:rotate-180 motion-reduce:transition-none"
            />
          </CollapsibleTrigger>
          <CollapsibleContent className="pt-2">
            <MatchDetails citation={citation} />
          </CollapsibleContent>
        </Collapsible>
      )}
    </div>
  );
}
