'use client';

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

const SHORTCUTS: ReadonlyArray<readonly [string[], string]> = [
  [['Ctrl / ⌘', 'K'], 'Search chats and documents, or run an action'],
  [['/'], 'Jump to the question box'],
  [['?'], 'Show these shortcuts'],
  [['Enter'], 'Send your question'],
  [['Shift', 'Enter'], 'Start a new line'],
  [['@'], 'Choose a document to ask about'],
  [['Esc'], 'Close a list, panel or dialog'],
];

interface KeyboardShortcutsDialogProps {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
}

export function KeyboardShortcutsDialog({
  isOpen,
  onOpenChange,
}: KeyboardShortcutsDialogProps) {
  return (
    <Dialog open={isOpen} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
          <DialogDescription>
            Work through Groundly without the mouse.
          </DialogDescription>
        </DialogHeader>
        <dl className="divide-y divide-border/70 text-sm">
          {SHORTCUTS.map(([keys, label]) => (
            <div key={label} className="flex items-center justify-between gap-4 py-2.5">
              <dt className="font-prose text-foreground/85">{label}</dt>
              <dd className="flex shrink-0 gap-1">
                {keys.map((key) => (
                  <kbd
                    key={key}
                    className="min-w-6 rounded-md border border-border bg-muted px-1.5 py-0.5 text-center font-mono text-[11px] text-muted-foreground"
                  >
                    {key}
                  </kbd>
                ))}
              </dd>
            </div>
          ))}
        </dl>
      </DialogContent>
    </Dialog>
  );
}
