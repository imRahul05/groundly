'use client';

import { Check } from 'lucide-react';
import type { MentionOption } from '@/hooks/use-mention';
import { cn } from '@/lib/utils';

export const MENTION_LISTBOX_ID = 'mention-listbox';

export function mentionOptionId(index: number): string {
  return `mention-option-${index}`;
}

interface MentionMenuProps {
  options: MentionOption[];
  activeIndex: number;
  left: number;
  onPick: (option: MentionOption) => void;
}

/** The list that opens above the question box when "@" is typed. */
export function MentionMenu({ options, activeIndex, left, onPick }: MentionMenuProps) {
  return (
    <ul
      id={MENTION_LISTBOX_ID}
      role="listbox"
      aria-label="Documents to ask about"
      style={{ left }}
      className="absolute bottom-full z-30 mb-2 max-h-60 w-72 max-w-[calc(100%-1.5rem)] overflow-y-auto rounded-xl bg-popover p-1.5 text-popover-foreground shadow-md ring-1 ring-foreground/10"
    >
      {options.map((option, index) => (
        <li
          key={option.id}
          id={mentionOptionId(index)}
          role="option"
          aria-selected={index === activeIndex}
          // Keep focus in the question box while choosing.
          onMouseDown={(event) => {
            event.preventDefault();
            onPick(option);
          }}
          className={cn(
            'flex min-h-11 cursor-pointer items-center gap-2.5 rounded-lg px-2.5 py-1.5 sm:min-h-9',
            index === activeIndex && 'bg-muted'
          )}
        >
          <span className="min-w-0 flex-1 font-prose text-[13px]">
            <span className="block truncate">{option.title}</span>
            <span className="block text-[11px] text-muted-foreground">
              {option.detail}
            </span>
          </span>
          {option.isSelected && (
            <Check aria-label="Already selected" className="size-3.5 shrink-0 text-muted-foreground" />
          )}
        </li>
      ))}
    </ul>
  );
}
