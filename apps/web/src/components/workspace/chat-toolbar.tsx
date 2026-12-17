'use client';

import type { Ref } from 'react';
import { PanelRight } from 'lucide-react';
import type { DocumentItem } from '@groundly/shared';
import { Button } from '@/components/ui/button';
import { DocumentPicker } from './document-picker';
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
  readyDocuments: DocumentItem[];
  selectedDocumentIds: string[];
  onToggleDocument: (documentId: string) => void;
  onClearDocuments: () => void;
}

/** One quiet row at the top right of the chat. */
export function ChatToolbar({
  isPanelDocked,
  isPanelOpen,
  onTogglePanel,
  toggleRef,
  readyDocuments,
  selectedDocumentIds,
  onToggleDocument,
  onClearDocuments,
}: ChatToolbarProps) {
  return (
    <div className="flex min-h-11 shrink-0 items-center justify-end gap-2 px-3 pt-1 sm:px-5">
      <DocumentPicker
        documents={readyDocuments}
        selectedIds={selectedDocumentIds}
        onToggle={onToggleDocument}
        onClear={onClearDocuments}
      />
      {isPanelDocked && (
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
      )}
    </div>
  );
}
