'use client';

import {
  BookOpenIcon,
  ExternalLinkIcon,
  GlobeIcon,
  Link2Icon,
} from 'lucide-react';
import {
  EXTERNAL_SOURCE_TYPES,
  type ExternalCitation,
} from '@groundly/shared';
import { Badge } from '@/components/ui/badge';
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from '@/components/ui/hover-card';
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from '@/components/ui/trace';

interface ExternalSourcesFooterProps {
  sources: readonly ExternalCitation[];
}

/**
 * Collapsible external sources bibliography built directly on shadcn/ui's
 * Base UI `Trace` (Sources pattern) and `HoverCard` (Inline Citation pattern).
 */
export function ExternalSourcesFooter({ sources }: ExternalSourcesFooterProps) {
  if (sources.length === 0) {
    return null;
  }

  return (
    <div className="pt-1">
      <Trace>
        <TraceCollapsible>
          <TraceCollapsibleTrigger>
            <TraceLine>
              <TraceIcon>
                <GlobeIcon />
              </TraceIcon>
              <TraceTitle>
                Used {sources.length} external{' '}
                {sources.length === 1 ? 'source' : 'sources'}
              </TraceTitle>
            </TraceLine>
          </TraceCollapsibleTrigger>
          <TraceCollapsibleContent keepMounted className="flex flex-wrap gap-1.5 pt-1">
            {sources.map((source) => {
              const Icon =
                source.sourceType === EXTERNAL_SOURCE_TYPES.DOCS
                  ? BookOpenIcon
                  : source.sourceType === EXTERNAL_SOURCE_TYPES.URL
                    ? Link2Icon
                    : GlobeIcon;

              return (
                <HoverCard key={source.id}>
                  <HoverCardTrigger
                    delay={200}
                    render={
                      <a
                        href={source.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-full border border-border/80 bg-muted/40 px-2.5 py-1 text-xs text-foreground transition-colors hover:bg-muted"
                      />
                    }
                  >
                    <span className="font-mono text-[10px] font-semibold text-blue-600 dark:text-blue-400">
                      {source.label}
                    </span>
                    <Icon className="size-3 shrink-0 text-muted-foreground" />
                    <span className="max-w-44 truncate">{source.domain}</span>
                    <ExternalLinkIcon className="size-2.5 shrink-0 text-muted-foreground" />
                  </HoverCardTrigger>
                  <HoverCardContent align="start" className="w-80 space-y-2 p-3">
                    <div className="flex items-start justify-between gap-2">
                      <a
                        href={source.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="line-clamp-2 text-xs font-medium text-blue-600 underline decoration-blue-600/40 underline-offset-2 hover:decoration-blue-600 dark:text-blue-400"
                      >
                        {source.title}
                      </a>
                      <Badge
                        variant="secondary"
                        className="shrink-0 font-mono text-[10px] font-normal"
                      >
                        {source.provider}
                      </Badge>
                    </div>
                    <p className="font-mono text-[10.5px] text-muted-foreground truncate">
                      {source.url}
                    </p>
                    {source.snippet && (
                      <p className="line-clamp-4 text-xs leading-relaxed text-muted-foreground">
                        {source.snippet}
                      </p>
                    )}
                  </HoverCardContent>
                </HoverCard>
              );
            })}
          </TraceCollapsibleContent>
        </TraceCollapsible>
      </Trace>
    </div>
  );
}
