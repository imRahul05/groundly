'use client';

import type { ReactNode } from 'react';
import {
  BarChart3,
  KeyRound,
  MoonStar,
  Plug,
  SlidersHorizontal,
  UserRound,
  X,
  type LucideIcon,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import { cn } from '@/lib/utils';

export const SETTINGS_SECTIONS = {
  KEYS: 'keys',
  ACCESS: 'access',
  USAGE: 'usage',
  APPEARANCE: 'appearance',
  SHORTCUTS: 'shortcuts',
  ACCOUNT: 'account',
} as const;

export type SettingsSection =
  (typeof SETTINGS_SECTIONS)[keyof typeof SETTINGS_SECTIONS];

const SECTIONS: ReadonlyArray<{
  id: SettingsSection;
  label: string;
  description: string;
  icon: LucideIcon;
}> = [
  {
    id: SETTINGS_SECTIONS.KEYS,
    label: 'API keys',
    description:
      'Use the free starter keys, or add your own for more models. Keys are write-only: nobody can read them back, including you.',
    icon: KeyRound,
  },
  {
    id: SETTINGS_SECTIONS.ACCESS,
    label: 'Access keys',
    description:
      'Let other apps and AI assistants (through MCP) search and ask your documents. Each key works until you revoke it.',
    icon: Plug,
  },
  {
    id: SETTINGS_SECTIONS.USAGE,
    label: 'Usage',
    description: 'Your free allowance, and what your answers have cost.',
    icon: BarChart3,
  },
  {
    id: SETTINGS_SECTIONS.APPEARANCE,
    label: 'Appearance',
    description: 'Choose how Groundly looks.',
    icon: MoonStar,
  },
  {
    id: SETTINGS_SECTIONS.SHORTCUTS,
    label: 'Keyboard shortcuts',
    description: 'Work through Groundly without the mouse.',
    icon: SlidersHorizontal,
  },
  {
    id: SETTINGS_SECTIONS.ACCOUNT,
    label: 'Account',
    description: '',
    icon: UserRound,
  },
];

interface SettingsDialogProps {
  /** The open section, or null when the window is closed. */
  section: SettingsSection | null;
  onSectionChange: (section: SettingsSection | null) => void;
  /** Content of each section; only the open one is mounted. */
  panels: Record<SettingsSection, ReactNode>;
}

/**
 * One window for the account settings. It keeps the same size whichever
 * section is open; only the content on the right changes and scrolls.
 */
export function SettingsDialog({
  section,
  onSectionChange,
  panels,
}: SettingsDialogProps) {
  const active = SECTIONS.find((item) => item.id === section) ?? SECTIONS[0];

  return (
    <Dialog
      open={section !== null}
      onOpenChange={(open) => {
        if (!open) onSectionChange(null);
      }}
    >
      <DialogContent
        showCloseButton={false}
        className="grid h-[min(640px,calc(100dvh-24px))] w-[min(860px,calc(100vw-24px))] max-w-none grid-cols-1 grid-rows-[auto_auto_minmax(0,1fr)] gap-0 overflow-hidden rounded-[18px] p-0 sm:h-[min(600px,calc(100dvh-24px))] sm:max-w-none sm:grid-cols-[200px_minmax(0,1fr)] sm:grid-rows-1"
      >
        {/* Mobile header bar keeps the close button separate from the tab strip */}
        <div className="flex items-center justify-between border-b border-line bg-rail px-4 py-2.5 sm:hidden">
          <h2 className="text-[15px] font-semibold text-foreground">Settings</h2>
          <DialogClose
            render={
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="Close settings"
                className="size-9 text-muted-foreground hover:text-foreground"
              />
            }
          >
            <X className="size-4" />
          </DialogClose>
        </div>

        {/* Desktop close button */}
        <DialogClose
          render={
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Close settings"
              className="absolute top-3 right-3 hidden sm:inline-flex"
            />
          }
        >
          <X className="size-4" />
        </DialogClose>

        <nav
          aria-label="Settings"
          className="flex gap-1 overflow-x-auto border-b border-line bg-rail px-3 py-2 sm:flex-col sm:gap-0.5 sm:overflow-x-visible sm:border-r sm:border-b-0 sm:px-2.5 sm:py-4"
        >
          <h2 className="mx-2.5 mt-0.5 mb-3 hidden text-[15px] font-semibold sm:block">
            Settings
          </h2>
          {SECTIONS.map(({ id, label, icon: Icon }) => {
            const isActive = id === active.id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => onSectionChange(id)}
                aria-current={isActive ? 'page' : undefined}
                className={cn(
                  'flex h-9 shrink-0 items-center gap-2 rounded-[10px] border border-transparent px-2.5 text-left text-[13px] whitespace-nowrap outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/60 sm:h-10 sm:gap-2.5 sm:text-sm',
                  isActive
                    ? 'border-line bg-card font-medium text-foreground'
                    : 'text-muted-foreground hover:bg-sunk hover:text-foreground',
                )}
              >
                <Icon aria-hidden="true" className="size-4 shrink-0" />
                {label}
              </button>
            );
          })}
        </nav>

        <section className="min-h-0 min-w-0 overflow-y-auto px-4 py-4 sm:px-6 sm:py-[22px]">
          <DialogTitle className="mb-1 font-sans text-lg font-semibold tracking-[-0.01em] sm:text-xl">
            {active.label}
          </DialogTitle>
          <DialogDescription className={cn('mb-4 text-sm text-muted-foreground sm:mb-[18px]', !active.description && 'sr-only')}>
            {active.description || active.label}
          </DialogDescription>
          {panels[active.id]}
        </section>
      </DialogContent>
    </Dialog>
  );
}
