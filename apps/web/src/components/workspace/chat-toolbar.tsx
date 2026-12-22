'use client';

import type { Ref } from 'react';
import { LayoutDashboard, PanelLeft, PanelRight } from 'lucide-react';
import type { DocumentItem } from '@groundly/shared';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { DocumentPicker } from './document-picker';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';

interface ChatToolbarProps {
  /** Name of the open chat. */
  title: string;
  /** The screen has room to dock the source panel. */
  isPanelDocked: boolean;
  isPanelOpen: boolean;
  onTogglePanel: () => void;
  toggleRef: Ref<HTMLButtonElement>;
  readyDocuments: DocumentItem[];
  selectedDocumentIds: string[];
  onToggleDocument: (documentId: string) => void;
  onSelectAllDocuments: (documentIds: string[]) => void;
  onClearDocuments: () => void;
  /** The left sidebar can be folded away on wide screens. */
  isSidebarOpen: boolean;
  onToggleSidebar: () => void;
  /** The floating Overview card; offered only when the panel can dock. */
  isOverviewOpen: boolean;
  onToggleOverview: () => void;
}

interface ToolbarToggleProps {
  label: string;
  isPressed: boolean;
  controls: string;
  onClick: () => void;
  icon: typeof PanelRight;
  className?: string;
  buttonRef?: Ref<HTMLButtonElement>;
}

/** An icon button that shows or hides one part of the workspace. */
function ToolbarToggle({
  label,
  isPressed,
  controls,
  onClick,
  icon: Icon,
  className,
  buttonRef,
}: ToolbarToggleProps) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            ref={buttonRef}
            type="button"
            variant="ghost"
            size="icon"
            onClick={onClick}
            aria-label={label}
            aria-pressed={isPressed}
            aria-controls={controls}
            className={cn(
              'size-8 text-muted-foreground hover:text-foreground aria-pressed:bg-muted aria-pressed:text-foreground',
              className
            )}
          />
        }
      >
        <Icon className="size-4" />
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  );
}

/** One quiet row at the top right of the chat. */
export function ChatToolbar({
  title,
  isPanelDocked,
  isPanelOpen,
  onTogglePanel,
  toggleRef,
  readyDocuments,
  selectedDocumentIds,
  onToggleDocument,
  onSelectAllDocuments,
  onClearDocuments,
  isSidebarOpen,
  onToggleSidebar,
  isOverviewOpen,
  onToggleOverview,
}: ChatToolbarProps) {
  return (
    <div className="flex min-h-11 shrink-0 items-center gap-2 px-3 pt-1 sm:h-14 sm:px-4 sm:pt-0">
      {/* While the sidebar is open its own button folds it; this one brings it back. */}
      {!isSidebarOpen && (
        <ToolbarToggle
          label="Show sidebar"
          isPressed={false}
          controls="workspace-sidebar"
          onClick={onToggleSidebar}
          icon={PanelLeft}
          className="hidden lg:inline-flex"
        />
      )}
      <h2 className="hidden min-w-0 flex-1 truncate text-sm font-semibold sm:block">
        {title}
      </h2>
      <div className="ml-auto flex min-w-0 shrink-0 items-center justify-end gap-2">
        <DocumentPicker
          documents={readyDocuments}
          selectedIds={selectedDocumentIds}
          onToggle={onToggleDocument}
          onSelectAll={onSelectAllDocuments}
          onClear={onClearDocuments}
        />
        {isPanelDocked && (
          <>
            <ToolbarToggle
              label={isPanelOpen ? 'Hide sources' : 'Show sources'}
              isPressed={isPanelOpen}
              controls="source-panel"
              onClick={onTogglePanel}
              icon={PanelRight}
              buttonRef={toggleRef}
            />
            <ToolbarToggle
              label={isOverviewOpen ? 'Hide overview' : 'Show overview'}
              isPressed={isOverviewOpen}
              controls="overview-panel"
              onClick={onToggleOverview}
              icon={LayoutDashboard}
            />
          </>
        )}
      </div>
    </div>
  );
}
