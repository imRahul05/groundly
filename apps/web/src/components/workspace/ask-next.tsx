'use client';

import { ChevronRight } from 'lucide-react';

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
    <section aria-label="Ask next" className="px-1">
      <h2 className="mb-1.5 text-[13px] text-faint">Ask next</h2>
      <ul className="border-t border-line">
        {suggestions.map((question) => (
          <li key={question} className="border-b border-line">
            <button
              type="button"
              disabled={isDisabled}
              onClick={() => onAsk(question)}
              className="flex min-h-11 w-full items-center gap-2.5 px-1 py-2.5 text-left text-[15px] text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 disabled:opacity-50"
            >
              <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-faint" />
              <span className="min-w-0">{question}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
