'use client';

import { Monitor, Moon, Sun, type LucideIcon } from 'lucide-react';
import {
  THEME_MODES,
  useThemeSwitch,
  type ThemeMode,
} from '@/components/ui/theme-toggle';
import { cn } from '@/lib/utils';

const CHOICES: ReadonlyArray<{
  value: ThemeMode;
  label: string;
  detail: string;
  icon: LucideIcon;
}> = [
  {
    value: THEME_MODES.LIGHT,
    label: 'Light',
    detail: 'Always light',
    icon: Sun,
  },
  { value: THEME_MODES.DARK, label: 'Dark', detail: 'Always dark', icon: Moon },
  {
    value: THEME_MODES.SYSTEM,
    label: 'System',
    detail: 'Follow your device',
    icon: Monitor,
  },
];

/** Light, dark or system. A choice applies at once. */
export function AppearancePanel() {
  const { activeTheme, switchTheme } = useThemeSwitch();

  return (
    <div role="radiogroup" aria-label="Theme" className="grid max-w-md gap-2">
      {CHOICES.map(({ value, label, detail, icon: Icon }) => {
        const isSelected = activeTheme === value;
        return (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={isSelected}
            onClick={() => switchTheme(value)}
            className={cn(
              'flex min-h-11 items-center gap-3 rounded-xl border px-3.5 py-2.5 text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/50',
              isSelected
                ? 'border-foreground/50 bg-muted/60'
                : 'border-border/80 hover:border-foreground/30 hover:bg-muted/40',
            )}
          >
            <Icon
              aria-hidden="true"
              className="size-4 shrink-0 text-muted-foreground"
            />
            <span className="min-w-0 flex-1">
              <span className="block font-prose text-[13px] font-medium">
                {label}
              </span>
              <span className="block font-prose text-xs text-muted-foreground">
                {detail}
              </span>
            </span>
            <span
              aria-hidden="true"
              className={cn(
                'flex size-4 shrink-0 items-center justify-center rounded-full border',
                isSelected ? 'border-foreground' : 'border-border',
              )}
            >
              {isSelected && (
                <span className="size-2 rounded-full bg-foreground" />
              )}
            </span>
          </button>
        );
      })}
    </div>
  );
}
