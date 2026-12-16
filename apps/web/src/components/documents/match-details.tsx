'use client';

import { Info } from 'lucide-react';
import type { CitationItem } from '@groundly/shared';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';

interface MetricCardProps {
  label: string;
  value: string;
  subtext: string;
  tooltip: string;
}

// Theoretical RRF ceiling when a chunk ranks #1 in both semantic & lexical lists (k = 60)
const MAX_RRF_SCORE = 2 / 61;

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

/** Why the search picked this passage. */
export function MatchDetails({ citation }: { citation: CitationItem }) {
  if (citation.rrfScore <= 0) {
    return (
      <p className="font-prose text-xs leading-relaxed text-muted-foreground">
        This passage was read as part of your full document set or as
        surrounding context, so it has no search score.
      </p>
    );
  }
  return (
    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
      <MetricCard
        label="Meaning Match"
        value={`${(citation.semanticScore * 100).toFixed(1)}%`}
        subtext="Semantic similarity"
        tooltip="How closely this passage matches the meaning of your question using vector embeddings (pgvector), even when exact words differ. Compare it between passages of one answer; the scale depends on the embedding model."
      />
      <MetricCard
        label="Keyword Match"
        value={getKeywordTier(citation.lexicalScore)}
        subtext={`Score ${citation.lexicalScore.toFixed(3)}`}
        tooltip="How frequently and closely your exact keywords appear in this passage (PostgreSQL full-text search). Higher raw scores mean stronger literal word overlap."
      />
      <MetricCard
        label="Overall Match"
        value={`${getNormalizedRrfPercent(citation.rrfScore)}%`}
        subtext={`RRF ${citation.rrfScore.toFixed(4)}`}
        tooltip="Combined ranking score (Reciprocal Rank Fusion, k = 60) merging both Meaning and Keyword search results. 100% means this passage ranked #1 in both searches."
      />
    </div>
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
