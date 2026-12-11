'use client';

import { useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Loader2,
  ShieldAlert,
  Sparkles,
  XCircle,
} from 'lucide-react';
import type { TraceStep } from '@verilens/shared';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible';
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
  const totalMs = steps.reduce((acc, s) => acc + (s.durationMs ?? 0), 0);

  return (
    <Collapsible open={isOpen || isStreaming} onOpenChange={setIsOpen}>
      <div className="rounded-lg border border-border/70 bg-muted/35 text-xs">
        <CollapsibleTrigger className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left transition-colors hover:bg-muted/60">
          <div className="flex items-center gap-2 min-w-0">
            {isStreaming ? (
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-foreground/80" />
            ) : hasAbstained ? (
              <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
            ) : (
              <Sparkles className="h-3.5 w-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
            )}
            <span className="font-medium text-foreground/90 truncate">
              {isStreaming && latestStep
                ? latestStep.label
                : hasAbstained
                  ? 'Abstention gate triggered'
                  : `Verified across ${steps.length} RAG steps`}
            </span>
            {totalMs > 0 && !isStreaming && (
              <span className="font-mono text-[10px] text-muted-foreground">
                {totalMs}ms
              </span>
            )}
          </div>
          {isOpen || isStreaming ? (
            <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
          )}
        </CollapsibleTrigger>

        <CollapsibleContent>
          <div className="space-y-1.5 border-t border-border/60 px-3 py-2.5">
            {steps.map((step) => (
              <div
                key={step.id}
                className="flex items-start justify-between gap-2"
              >
                <div className="flex items-start gap-2 min-w-0">
                  <StepStatusIcon status={step.status} />
                  <div className="min-w-0">
                    <span className="font-medium text-foreground/90">
                      {step.label}
                    </span>
                    <p className="text-[11px] leading-relaxed text-muted-foreground">
                      {step.detail}
                    </p>
                  </div>
                </div>
                {step.durationMs !== undefined && (
                  <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                    {step.durationMs}ms
                  </span>
                )}
              </div>
            ))}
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
        <CheckCircle2 className={cn('h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400')} />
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
