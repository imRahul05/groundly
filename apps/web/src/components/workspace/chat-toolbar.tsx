'use client';

import type { Ref } from 'react';
import { PanelRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';

interface ChatToolbarProps {
  /** The screen has room to dock the source panel. */
  isPanelDocked: boolean;
  isPanelOpen: boolean;
  onTogglePanel: () => void;
  toggleRef: Ref<HTMLButtonElement>;
}

/** One quiet row at the top right of the chat. */
export function ChatToolbar({
  isPanelDocked,
  isPanelOpen,
  onTogglePanel,
  toggleRef,
}: ChatToolbarProps) {
  if (!isPanelDocked) {
    return null;
  }
  return (
    <div className="flex h-11 shrink-0 items-center justify-end gap-2 px-3 sm:px-5">
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              ref={toggleRef}
              type="button"
              variant="ghost"
              size="icon"
              onClick={onTogglePanel}
              aria-label={isPanelOpen ? 'Hide sources panel' : 'Show sources panel'}
              aria-expanded={isPanelOpen}
              aria-controls="source-panel"
              className="size-8 text-muted-foreground hover:text-foreground"
            />
          }
        >
          <PanelRight className="size-4" />
        </TooltipTrigger>
        <TooltipContent side="bottom">
          {isPanelOpen ? 'Hide sources' : 'Show sources'}
        </TooltipContent>
      </Tooltip>
    </div>
  );
}
