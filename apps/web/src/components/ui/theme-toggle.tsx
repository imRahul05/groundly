'use client';

import { useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import { useTheme } from 'next-themes';
import { Monitor, Moon, Sun } from 'lucide-react';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';

export const THEME_MODES = {
  LIGHT: 'light',
  DARK: 'dark',
  SYSTEM: 'system',
} as const;

export type ThemeMode = (typeof THEME_MODES)[keyof typeof THEME_MODES];

const THEME_CYCLE: readonly ThemeMode[] = [
  THEME_MODES.LIGHT,
  THEME_MODES.DARK,
  THEME_MODES.SYSTEM,
] as const;

const THEME_META: Record<ThemeMode, { label: string; icon: typeof Sun }> = {
  light: { label: 'Light', icon: Sun },
  dark: { label: 'Dark', icon: Moon },
  system: { label: 'System', icon: Monitor },
};

function subscribeNoop(): () => void {
  return () => undefined;
}

function useIsClientMounted(): boolean {
  return useSyncExternalStore(
    subscribeNoop,
    () => true,
    () => false
  );
}

function resolveEffectiveAppearance(mode: ThemeMode): 'light' | 'dark' {
  if (mode === THEME_MODES.DARK) return 'dark';
  if (mode === THEME_MODES.LIGHT) return 'light';
  if (
    typeof window !== 'undefined' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches
  ) {
    return 'dark';
  }
  return 'light';
}

function runDirectionalThemeTransition(
  nextAppearance: 'light' | 'dark',
  applyTheme: () => void
): void {
  const isReducedMotion =
    typeof window !== 'undefined' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  if (typeof document.startViewTransition !== 'function' || isReducedMotion) {
    applyTheme();
    return;
  }

  // Light -> Dark sweeps top to bottom; Dark -> Light sweeps bottom to top
  const direction = nextAppearance === 'dark' ? 'to-dark' : 'to-light';
  const root = document.documentElement;
  root.setAttribute('data-theme-transition', direction);

  const transition = document.startViewTransition(() => {
    root.classList.toggle('dark', nextAppearance === 'dark');
    root.style.colorScheme = nextAppearance;
    flushSync(applyTheme);
  });

  void transition.finished.finally(() => {
    root.removeAttribute('data-theme-transition');
  });
}

/** The chosen theme and a setter that uses the same sweep as the header toggle. */
export function useThemeSwitch(): {
  activeTheme: ThemeMode;
  switchTheme: (nextTheme: ThemeMode) => void;
} {
  const { theme, resolvedTheme, setTheme } = useTheme();
  const isMounted = useIsClientMounted();

  const activeTheme: ThemeMode =
    isMounted &&
    (theme === THEME_MODES.LIGHT ||
      theme === THEME_MODES.DARK ||
      theme === THEME_MODES.SYSTEM)
      ? theme
      : THEME_MODES.SYSTEM;

  function switchTheme(nextTheme: ThemeMode) {
    const currentAppearance: 'light' | 'dark' =
      resolvedTheme === 'dark' ? 'dark' : 'light';
    const nextAppearance = resolveEffectiveAppearance(nextTheme);
    if (currentAppearance === nextAppearance) {
      setTheme(nextTheme);
      return;
    }
    runDirectionalThemeTransition(nextAppearance, () => setTheme(nextTheme));
  }

  return { activeTheme, switchTheme };
}

export function ThemeToggle() {
  const { theme, resolvedTheme, setTheme } = useTheme();
  const isMounted = useIsClientMounted();

  const activeTheme: ThemeMode =
    isMounted &&
    (theme === THEME_MODES.LIGHT ||
      theme === THEME_MODES.DARK ||
      theme === THEME_MODES.SYSTEM)
      ? theme
      : THEME_MODES.SYSTEM;

  const currentIdx = THEME_CYCLE.indexOf(activeTheme);
  const nextTheme: ThemeMode =
    THEME_CYCLE[(currentIdx + 1) % THEME_CYCLE.length] ?? THEME_MODES.LIGHT;

  const CurrentIcon = THEME_META[activeTheme].icon;
  const currentLabel = THEME_META[activeTheme].label;
  const nextLabel = THEME_META[nextTheme].label;

  function handleCycleTheme() {
    const currentAppearance: 'light' | 'dark' =
      resolvedTheme === 'dark' ? 'dark' : 'light';
    const nextAppearance = resolveEffectiveAppearance(nextTheme);

    if (currentAppearance === nextAppearance) {
      setTheme(nextTheme);
      return;
    }

    runDirectionalThemeTransition(nextAppearance, () => setTheme(nextTheme));
  }

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            onClick={handleCycleTheme}
            aria-label={`Theme: ${currentLabel}. Click to switch to ${nextLabel}`}
            className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-full border border-border/80 bg-muted/45 text-muted-foreground transition-colors hover:border-foreground/30 hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
          />
        }
      >
        <CurrentIcon className="h-3.5 w-3.5" />
      </TooltipTrigger>
      <TooltipContent side="bottom" sideOffset={6}>
        Theme: {currentLabel} · Click for {nextLabel}
      </TooltipContent>
    </Tooltip>
  );
}
