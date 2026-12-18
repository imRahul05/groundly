'use client';

import type { ReactNode } from 'react';
import {
  BarChart3,
  KeyRound,
  MoonStar,
  Plug,
  SlidersHorizontal,
  UserRound,
  type LucideIcon,
} from 'lucide-react';
import {
  Dialog,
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
      <DialogContent className="grid h-[min(600px,calc(100%-24px))] w-[min(860px,calc(100vw-24px))] max-w-none grid-cols-1 grid-rows-[auto_minmax(0,1fr)] gap-0 overflow-hidden rounded-[18px] p-0 sm:max-w-none sm:grid-cols-[200px_minmax(0,1fr)] sm:grid-rows-1">
        <nav
          aria-label="Settings"
          // On phones the tabs scroll sideways and stop short of the close button.
          className="mr-12 flex gap-0.5 overflow-x-auto border-b border-line bg-rail p-2.5 sm:mr-0 sm:flex-col sm:overflow-x-visible sm:border-r sm:border-b-0 sm:px-2.5 sm:py-4"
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
                  'flex h-11 shrink-0 items-center gap-2.5 rounded-[10px] border border-transparent px-2.5 text-left text-sm whitespace-nowrap outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/60 sm:h-10',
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

        <section className="min-h-0 min-w-0 overflow-y-auto px-4 py-[22px] sm:px-6">
          <DialogTitle className="mb-1 font-sans text-xl font-semibold tracking-[-0.01em]">
            {active.label}
          </DialogTitle>
          <DialogDescription className={cn('mb-[18px] text-sm text-muted-foreground', !active.description && 'sr-only')}>
            {active.description || active.label}
          </DialogDescription>
          {panels[active.id]}
        </section>
      </DialogContent>
    </Dialog>
  );
}
