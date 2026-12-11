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
    <div className="flex flex-wrap gap-2">
      {suggestions.map((question, idx) => (
        <button
          key={`${idx}-${question.slice(0, 24)}`}
          type="button"
          disabled={isDisabled}
          onClick={() => onSelect(question)}
          className="group inline-flex max-w-full items-center gap-1.5 rounded-full border border-border/80 bg-card px-3 py-1.5 text-left text-xs text-foreground/85 transition-all hover:border-foreground/40 hover:bg-muted/60 disabled:opacity-50"
        >
          <span className="truncate">{question}</span>
          <ArrowUpRight className="h-3 w-3 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
        </button>
      ))}
    </div>
  );
}
