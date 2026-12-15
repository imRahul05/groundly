'use client';

import { useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  Loader2,
  ShieldAlert,
  Sparkles,
  XCircle,
} from 'lucide-react';
import type { TraceStep } from '@groundly/shared';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible';
import { formatDuration } from '@/lib/format';
import { cn } from '@/lib/utils';

interface TracePanelProps {
  steps: TraceStep[];
  isStreaming: boolean;
}

export function TracePanel({ steps, isStreaming }: TracePanelProps) {
  const [isOpen, setIsOpen] = useState(false);

  if (steps.length === 0) {
    return null;
  }

  const latestStep = steps[steps.length - 1];
  const hasAbstained = steps.some((s) => s.status === 'abstained');
  const isRouteOnly = steps.length === 1 && steps[0]?.id === 'route';
  const headerLabel =
    isStreaming && latestStep
      ? latestStep.label
      : isRouteOnly && hasAbstained
        ? 'Skipped document search'
        : isRouteOnly
          ? 'Replied directly'
          : hasAbstained
            ? 'No matching info found'
            : 'Answered from your documents';
  const totalMs = steps.reduce((acc, s) => acc + (s.durationMs ?? 0), 0);
  const expanded = isOpen || isStreaming;

  return (
    <Collapsible open={expanded} onOpenChange={setIsOpen}>
      <div className="rounded-xl border border-border/70 bg-muted/35 text-xs shadow-2xs">
        <CollapsibleTrigger className="flex w-full cursor-pointer items-center justify-between gap-2 px-3.5 py-2.5 text-left transition-colors hover:bg-muted/60">
          <div className="flex items-center gap-2 min-w-0">
            {isStreaming ? (
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-foreground/80" />
            ) : hasAbstained ? (
              <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
            ) : (
              <Sparkles className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
            )}
            <span className="font-medium text-foreground/90 truncate">
              {headerLabel}
            </span>
            {totalMs > 0 && !isStreaming && (
              <span className="rounded-full border border-border/70 bg-background/70 px-1.5 py-px font-mono text-[10px] tabular-nums text-muted-foreground">
                {formatDuration(totalMs)}
              </span>
            )}
          </div>
          <ChevronDown
            className={cn(
              'h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform duration-200',
              expanded ? 'rotate-180' : 'rotate-0'
            )}
          />
        </CollapsibleTrigger>

        <CollapsibleContent>
          <div className="border-t border-border/60 px-3.5 py-3">
            <ol className="space-y-0">
              {steps.map((step, index) => {
                const isLast = index === steps.length - 1;
                return (
                  <li
                    key={step.id}
                    className="relative flex items-stretch justify-between gap-3"
                  >
                    <div className="flex gap-2.5 min-w-0 flex-1">
                      <div className="flex flex-col items-center">
                        <StepStatusIcon status={step.status} />
                        {!isLast && (
                          <span
                            aria-hidden="true"
                            className="my-1 w-px flex-1 bg-border/80"
                          />
                        )}
                      </div>
                      <div className={cn('min-w-0 flex-1', !isLast && 'pb-3')}>
                        <span className="font-medium text-foreground/90">
                          {step.label}
                        </span>
                        <p className="mt-0.5 font-prose text-[12px] leading-relaxed text-muted-foreground">
                          {step.detail}
                        </p>
                      </div>
                    </div>
                    {step.durationMs !== undefined && (
                      <span className="shrink-0 pt-0.5 font-mono text-[10px] tabular-nums text-muted-foreground">
                        {formatDuration(step.durationMs)}
                      </span>
                    )}
                  </li>
                );
              })}
            </ol>
          </div>
        </CollapsibleContent>
      </div>
    </Collapsible>
  );
}

function StepStatusIcon({ status }: { status: TraceStep['status'] }) {
  return (
    <span className="mt-0.5 shrink-0">
      {status === 'running' && (
        <Loader2 className="h-3.5 w-3.5 animate-spin text-foreground/70" />
      )}
      {status === 'done' && (
        <CheckCircle2
          className={cn('h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400')}
        />
      )}
      {status === 'abstained' && (
        <ShieldAlert className="h-3.5 w-3.5 text-amber-600 dark:text-amber-400" />
      )}
      {status === 'error' && (
        <XCircle className="h-3.5 w-3.5 text-destructive" />
      )}
    </span>
  );
}
