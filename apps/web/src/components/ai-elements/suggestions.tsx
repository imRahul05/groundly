'use client';

import { ArrowUpRight } from 'lucide-react';

interface SuggestionsBarProps {
  suggestions: string[];
  onSelect: (question: string) => void;
  isDisabled?: boolean;
}

export function SuggestionsBar({
  suggestions,
  onSelect,
  isDisabled = false,
}: SuggestionsBarProps) {
  if (suggestions.length === 0) {
    return null;
  }

  return (
    <div className="flex w-full min-w-0 flex-col items-stretch gap-2 sm:items-center">
      {suggestions.map((question, idx) => (
        <button
          key={`${idx}-${question.slice(0, 24)}`}
          type="button"
          disabled={isDisabled}
          onClick={() => onSelect(question)}
          className="group flex w-full min-w-0 max-w-full cursor-pointer items-start justify-between gap-2.5 rounded-xl border border-border/80 bg-card px-3.5 py-2.5 text-left font-sans text-xs leading-relaxed text-foreground/85 transition-all hover:border-foreground/40 hover:bg-muted/60 disabled:opacity-50 sm:w-auto sm:items-center sm:rounded-full sm:px-4 sm:py-2"
        >
          <span className="min-w-0 flex-1 whitespace-normal break-words">
            {question}
          </span>
          <ArrowUpRight className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5 sm:mt-0 sm:h-3.5 sm:w-3.5" />
        </button>
      ))}
    </div>
  );
}
