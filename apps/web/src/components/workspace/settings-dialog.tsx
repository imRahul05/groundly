'use client';

import type { ReactNode } from 'react';
import {
  BarChart3,
  KeyRound,
  MoonStar,
  SlidersHorizontal,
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
  USAGE: 'usage',
  APPEARANCE: 'appearance',
  SHORTCUTS: 'shortcuts',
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
      'Keys are write-only: they are never shown, copied or sent back by the server.',
    icon: KeyRound,
  },
  {
    id: SETTINGS_SECTIONS.USAGE,
    label: 'Usage',
    description: 'What your answers have cost so far.',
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
      <DialogContent className="flex h-[min(640px,calc(100dvh-2rem))] w-[calc(100vw-1.5rem)] max-w-none flex-col gap-0 overflow-hidden p-0 sm:max-w-5xl sm:flex-row">
        <nav
          aria-label="Settings"
          // On phones the tabs scroll sideways and stop short of the close button.
          className="mr-12 flex shrink-0 gap-1 overflow-x-auto border-border/70 p-2 sm:mr-0 sm:w-52 sm:flex-col sm:overflow-x-visible sm:border-r sm:bg-muted/30 sm:p-3"
        >
          <p className="hidden px-2 pt-1 pb-2 font-prose text-[11.5px] font-medium text-muted-foreground sm:block">
            Settings
          </p>
          {SECTIONS.map(({ id, label, icon: Icon }) => {
            const isActive = id === active.id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => onSectionChange(id)}
                aria-current={isActive ? 'page' : undefined}
                className={cn(
                  'flex min-h-11 shrink-0 items-center gap-2 rounded-lg px-2.5 text-left font-prose text-[13px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/50 sm:min-h-9',
                  isActive
                    ? 'bg-muted font-medium text-foreground'
                    : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground',
                )}
              >
                <Icon aria-hidden="true" className="size-4 shrink-0" />
                {label}
              </button>
            );
          })}
        </nav>

        <section className="flex min-h-0 min-w-0 flex-1 flex-col border-t border-border/70 sm:border-t-0">
          <header className="shrink-0 border-b border-border/70 px-5 py-4 pr-12">
            <DialogTitle className="text-sm font-semibold">
              {active.label}
            </DialogTitle>
            <DialogDescription className="mt-0.5 text-xs">
              {active.description}
            </DialogDescription>
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
            {panels[active.id]}
          </div>
        </section>
      </DialogContent>
    </Dialog>
  );
}
