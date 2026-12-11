'use client';

import { useState } from 'react';
import { Brain, ChevronDown, ChevronRight } from 'lucide-react';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible';

interface ReasoningBlockProps {
  reasoning: string;
  isStreaming: boolean;
}

export function ReasoningBlock({ reasoning, isStreaming }: ReasoningBlockProps) {
  const [userExpanded, setUserExpanded] = useState<boolean | null>(null);

  if (!reasoning || reasoning.trim().length === 0) {
    return null;
  }

  // Auto-open while thinking streams, fold once done unless the user manually toggled
  const isOpen = userExpanded ?? isStreaming;

  return (
    <Collapsible
      open={isOpen}
      onOpenChange={(next) => setUserExpanded(next)}
    >
      <div className="rounded-lg border border-border/70 bg-card/60 text-xs">
        <CollapsibleTrigger className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left transition-colors hover:bg-muted/50">
          <div className="flex items-center gap-2">
            <Brain
              className={`h-3.5 w-3.5 ${
                isStreaming
                  ? 'animate-pulse text-foreground'
                  : 'text-muted-foreground'
              }`}
            />
            <span className="font-medium text-foreground/85">
              {isStreaming ? 'Reasoning through sources…' : 'Chain of thought'}
            </span>
          </div>
          {isOpen ? (
            <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" />
          ) : (
            <ChevronRight className="h-3.5 w-3.5 text-muted-foreground" />
          )}
        </CollapsibleTrigger>

        <CollapsibleContent>
          <div className="max-h-64 overflow-y-auto border-t border-border/60 px-3 py-2.5 font-mono text-[11px] leading-relaxed whitespace-pre-wrap text-muted-foreground">
            {reasoning}
          </div>
        </CollapsibleContent>
      </div>
    </Collapsible>
  );
}
