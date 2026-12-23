'use client';

import {
  AlertCircleIcon,
  BotIcon,
  CheckCircle2Icon,
  Loader2Icon,
  WrenchIcon,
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

/**
 * Renders delegated sub-agent runs (e.g., Vision Sub-Agent) using shadcn/ui's
 * official Base UI `Trace` + `TraceCollapsible` Subagent composition
 * (https://ui.shadcn.com/docs/ai-elements/subagent).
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
                    <BotIcon className="size-3" />
                    {step.subagent.modelLabel}
                  </Badge>
                  {step.durationMs !== undefined && (
                    <TraceDescription>
                      {formatDuration(step.durationMs)}
                    </TraceDescription>
                  )}
                </TraceLine>
              </TraceCollapsibleTrigger>
              <TraceCollapsibleContent keepMounted className="flex flex-col gap-2">
                {step.subagent.tools && step.subagent.tools.length > 0 && (
                  <Trace>
                    {step.subagent.tools.map((toolName, idx) => (
                      <TraceLine key={`${step.id}-tool-${idx}`}>
                        <TraceIcon>
                          <WrenchIcon />
                        </TraceIcon>
                        <TraceTitle className="font-mono text-xs">
                          {toolName}
                        </TraceTitle>
                      </TraceLine>
                    ))}
                  </Trace>
                )}
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {step.subagent.summary ?? step.detail}
                </p>
              </TraceCollapsibleContent>
            </TraceCollapsible>
          </Trace>
        );
      })}
    </div>
  );
}
