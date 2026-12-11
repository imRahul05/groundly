'use client';

import { useMemo, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  Brain,
  Check,
  ChevronDown,
  Loader2,
} from 'lucide-react';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible';
import { parseReasoningSteps, type ReasoningStep } from '@/lib/format';
import { cn } from '@/lib/utils';

interface ReasoningBlockProps {
  reasoning: string;
  isStreaming: boolean;
}

export function ReasoningBlock({ reasoning, isStreaming }: ReasoningBlockProps) {
  const [userExpanded, setUserExpanded] = useState<boolean | null>(null);

  const steps = useMemo(() => parseReasoningSteps(reasoning), [reasoning]);

  if (steps.length === 0) {
    return null;
  }

  // Auto-open while thinking streams, fold once done unless the user manually toggled
  const isOpen = userExpanded ?? isStreaming;
  const titledStepCount = steps.filter((s) => s.title.length > 0).length;

  return (
    <Collapsible
      open={isOpen}
      onOpenChange={(next) => setUserExpanded(next)}
    >
      <div className="rounded-xl border border-border/70 bg-card/65 text-xs shadow-2xs">
        <CollapsibleTrigger className="flex w-full cursor-pointer items-center justify-between gap-2 px-3.5 py-2.5 text-left transition-colors hover:bg-muted/45">
          <div className="flex items-center gap-2 min-w-0">
            <Brain
              className={cn(
                'h-3.5 w-3.5 shrink-0',
                isStreaming
                  ? 'animate-pulse text-foreground'
                  : 'text-muted-foreground'
              )}
            />
            <span className="font-medium text-foreground/90">
              {isStreaming ? 'Reasoning through sources…' : 'Chain of thought'}
            </span>
            {titledStepCount > 1 && (
              <span className="rounded-full border border-border/70 bg-muted/60 px-1.5 py-px font-mono text-[10px] text-muted-foreground">
                {titledStepCount} steps
              </span>
            )}
          </div>
          <ChevronDown
            className={cn(
              'h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform duration-200',
              isOpen ? 'rotate-180' : 'rotate-0'
            )}
          />
        </CollapsibleTrigger>

        <CollapsibleContent>
          <div className="max-h-80 overflow-y-auto border-t border-border/60 px-3.5 py-3">
            <ol className="space-y-0">
              {steps.map((step, index) => {
                const isLast = index === steps.length - 1;
                const isActive = isStreaming && isLast;
                return (
                  <ChainOfThoughtStep
                    key={step.id}
                    step={step}
                    isLast={isLast}
                    isActive={isActive}
                  />
                );
              })}
            </ol>
          </div>
        </CollapsibleContent>
      </div>
    </Collapsible>
  );
}

interface ChainOfThoughtStepProps {
  step: ReasoningStep;
  isLast: boolean;
  isActive: boolean;
}

function ChainOfThoughtStep({
  step,
  isLast,
  isActive,
}: ChainOfThoughtStepProps) {
  return (
    <li className="relative flex gap-3">
      {/* Timeline rail & node */}
      <div className="flex flex-col items-center">
        <span
          className={cn(
            'mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full border transition-colors',
            isActive
              ? 'border-foreground/50 bg-foreground/10 text-foreground'
              : 'border-border bg-muted/70 text-muted-foreground'
          )}
        >
          {isActive ? (
            <Loader2 className="h-2.5 w-2.5 animate-spin" />
          ) : (
            <Check className="h-2.5 w-2.5" />
          )}
        </span>
        {!isLast && (
          <span
            aria-hidden="true"
            className="my-1 w-px flex-1 bg-border/80"
          />
        )}
      </div>

      {/* Step content */}
      <div className={cn('min-w-0 flex-1', !isLast && 'pb-4')}>
        {step.title && (
          <p className="font-prose text-[13px] font-semibold leading-snug text-foreground/90">
            {step.title}
          </p>
        )}
        {step.body && (
          <div
            className={cn(
              'font-prose text-[12.5px] leading-relaxed text-muted-foreground',
              step.title && 'mt-1'
            )}
          >
            <ReactMarkdown
              remarkPlugins={[remarkGfm]}
              disallowedElements={['img']}
              unwrapDisallowed
              components={{
                p: ({ children }) => (
                  <p className="mb-2 last:mb-0">{children}</p>
                ),
                strong: ({ children }) => (
                  <strong className="font-semibold text-foreground/85">
                    {children}
                  </strong>
                ),
                em: ({ children }) => <em className="italic">{children}</em>,
                ul: ({ children }) => (
                  <ul className="my-1.5 list-disc space-y-1 pl-4">{children}</ul>
                ),
                ol: ({ children }) => (
                  <ol className="my-1.5 list-decimal space-y-1 pl-4">
                    {children}
                  </ol>
                ),
                li: ({ children }) => <li>{children}</li>,
                code: ({ children }) => (
                  <code className="rounded bg-muted px-1 py-0.5 font-mono text-[11px] text-foreground/85">
                    {children}
                  </code>
                ),
              }}
            >
              {step.body}
            </ReactMarkdown>
          </div>
        )}
      </div>
    </li>
  );
}
