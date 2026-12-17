'use client';

import { ArrowUpRight } from 'lucide-react';

interface AskNextProps {
  suggestions: string[];
  onAsk: (question: string) => void;
  isDisabled: boolean;
}

/** Up to three follow-up questions under the latest answer. */
export function AskNext({ suggestions, onAsk, isDisabled }: AskNextProps) {
  if (suggestions.length === 0) {
    return null;
  }
  return (
    <section aria-label="Ask next" className="space-y-1.5 px-1">
      <h2 className="font-prose text-[11.5px] font-medium text-muted-foreground">
        Ask next
      </h2>
      <ul className="flex flex-col items-start gap-1.5">
        {suggestions.map((question) => (
          <li key={question} className="max-w-full">
            <button
              type="button"
              disabled={isDisabled}
              onClick={() => onAsk(question)}
              className="group flex min-h-11 max-w-full items-center gap-2 rounded-xl border border-border/80 px-3.5 py-2 text-left font-prose text-[13px] text-foreground/85 outline-none transition-colors hover:border-foreground/40 hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring/50 disabled:opacity-50 sm:min-h-9"
            >
              <span className="min-w-0">{question}</span>
              <ArrowUpRight aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
