'use client';

import {
  AlertCircleIcon,
  BotIcon,
  CheckCircle2Icon,
  ExternalLinkIcon,
  GlobeIcon,
  Link2Icon,
  Loader2Icon,
  SearchIcon,
  WrenchIcon,
  ZapIcon,
} from 'lucide-react';
import type { TraceStep } from '@groundly/shared';
import { Badge } from '@/components/ui/badge';
import {
  Trace,
  TraceCollapsible,
  TraceCollapsibleContent,
  TraceCollapsibleTrigger,
  TraceDescription,
  TraceIcon,
  TraceLine,
  TraceTitle,
} from '@/components/ui/trace';
import { formatDuration } from '@/lib/format';

interface SubagentRunsProps {
  steps: readonly TraceStep[];
}

function isSafeHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

/**
 * Renders delegated sub-agent & tool runs (Vision, Web Search, Link Reader)
 * using shadcn/ui's Base UI `Trace` + AI Elements search-result pill layout.
 */
export function SubagentRuns({ steps }: SubagentRunsProps) {
  const subagentSteps = steps.filter(
    (step): step is TraceStep & { subagent: NonNullable<TraceStep['subagent']> } =>
      Boolean(step.subagent)
  );

  if (subagentSteps.length === 0) {
    return null;
  }

  return (
    <div className="mt-2 flex flex-col gap-2">
      {subagentSteps.map((step) => {
        const lineStatus =
          step.status === 'running'
            ? 'running'
            : step.status === 'error'
              ? 'error'
              : undefined;
        const isWebStep = step.subagent.modelLabel === 'Web';
        const isLinkStep = step.subagent.modelLabel === 'Link';
        const sources = step.externalSources ?? [];

        return (
          <Trace key={step.id}>
            <TraceCollapsible defaultOpen={step.status === 'running'}>
              <TraceCollapsibleTrigger>
                <TraceLine status={lineStatus}>
                  <TraceIcon>
                    {step.status === 'running' ? (
                      <Loader2Icon className="animate-spin" />
                    ) : step.status === 'error' ? (
                      <AlertCircleIcon />
                    ) : (
                      <CheckCircle2Icon />
                    )}
                  </TraceIcon>
                  <TraceTitle>{step.subagent.name}</TraceTitle>
                  <Badge
                    variant="secondary"
                    className="h-5 gap-1 px-1.5 font-mono text-[10px] font-normal"
                  >
                    {isWebStep ? (
                      <GlobeIcon className="size-3" />
                    ) : isLinkStep ? (
                      <Link2Icon className="size-3" />
                    ) : (
                      <BotIcon className="size-3" />
                    )}
                    {step.subagent.modelLabel}
                  </Badge>
                  {step.durationMs !== undefined && (
                    <TraceDescription>
                      {formatDuration(step.durationMs)}
                    </TraceDescription>
                  )}
                  {step.cached && step.status === 'done' && (
                    <Badge
                      variant="secondary"
                      className="h-5 gap-1 border border-emerald-500/30 bg-emerald-500/10 px-1.5 font-mono text-[10px] font-medium text-emerald-700 dark:border-emerald-400/30 dark:bg-emerald-400/15 dark:text-emerald-300"
                    >
                      <ZapIcon className="size-2.5" aria-hidden="true" />
                      Cached
                    </Badge>
                  )}
                </TraceLine>
              </TraceCollapsibleTrigger>
              <TraceCollapsibleContent keepMounted className="flex flex-col gap-2.5">
                {step.subagent.tools && step.subagent.tools.length > 0 && (
                  <Trace>
                    {step.subagent.tools.map((toolName, idx) => (
                      <TraceLine key={`${step.id}-tool-${idx}`}>
                        <TraceIcon>
                          {isWebStep ? (
                            <SearchIcon />
                          ) : isLinkStep ? (
                            <Link2Icon />
                          ) : (
                            <WrenchIcon />
                          )}
                        </TraceIcon>
                        <TraceTitle className="font-mono text-xs">
                          {toolName}
                        </TraceTitle>
                      </TraceLine>
                    ))}
                  </Trace>
                )}

                {sources.length > 0 ? (
                  <div
                    className="flex flex-wrap gap-1.5 pt-0.5"
                    aria-label="Searched web sources"
                  >
                    {sources.map((src) => {
                      const safeUrl = isSafeHttpUrl(src.url);
                      const pillClass =
                        'group inline-flex max-w-full items-center gap-1.5 rounded-full border border-border/80 bg-muted/45 px-2.5 py-1 text-[11px] text-foreground/90 transition-colors hover:border-foreground/30 hover:bg-muted';
                      const pillInner = (
                        <>
                          <GlobeIcon className="size-3 shrink-0 text-muted-foreground" />
                          <span className="max-w-44 truncate font-medium">
                            {src.domain}
                          </span>
                          <span className="max-w-36 truncate text-muted-foreground">
                            · {src.title}
                          </span>
                          {safeUrl && (
                            <ExternalLinkIcon className="size-2.5 shrink-0 text-muted-foreground/70 transition-colors group-hover:text-foreground" />
                          )}
                        </>
                      );

                      return safeUrl ? (
                        <a
                          key={src.id}
                          href={src.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={src.title}
                          className={pillClass}
                        >
                          {pillInner}
                        </a>
                      ) : (
                        <span key={src.id} title={src.title} className={pillClass}>
                          {pillInner}
                        </span>
                      );
                    })}
                  </div>
                ) : (
                  (step.subagent.summary ?? step.detail) && (
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      {step.subagent.summary ?? step.detail}
                    </p>
                  )
                )}
              </TraceCollapsibleContent>
            </TraceCollapsible>
          </Trace>
        );
      })}
    </div>
  );
}
