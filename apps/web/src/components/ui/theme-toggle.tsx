'use client';

import { useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';
import { useTheme } from 'next-themes';
import { Monitor, Moon, Sun } from 'lucide-react';

export const THEME_MODES = {
  LIGHT: 'light',
  SYSTEM: 'system',
  DARK: 'dark',
} as const;

export type ThemeMode = (typeof THEME_MODES)[keyof typeof THEME_MODES];

interface ThemeOptionItem {
  value: ThemeMode;
  label: string;
  icon: typeof Sun;
}

const THEME_OPTIONS: readonly ThemeOptionItem[] = [
  { value: THEME_MODES.LIGHT, label: 'Light', icon: Sun },
  { value: THEME_MODES.SYSTEM, label: 'System', icon: Monitor },
  { value: THEME_MODES.DARK, label: 'Dark', icon: Moon },
] as const;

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

  function handleSelectTheme(nextMode: ThemeMode) {
    if (nextMode === activeTheme) {
      return;
    }

    const currentAppearance: 'light' | 'dark' =
      resolvedTheme === 'dark' ? 'dark' : 'light';
    const nextAppearance = resolveEffectiveAppearance(nextMode);

    if (currentAppearance === nextAppearance) {
      setTheme(nextMode);
      return;
    }

    runDirectionalThemeTransition(nextAppearance, () => setTheme(nextMode));
  }

  return (
    <div
      role="group"
      aria-label="Color theme"
      className="inline-flex h-8 items-center gap-0.5 rounded-full border border-border/80 bg-muted/45 p-0.5"
    >
      {THEME_OPTIONS.map((option) => {
        const Icon = option.icon;
        const isSelected = isMounted && activeTheme === option.value;

        return (
          <button
            key={option.value}
            type="button"
            onClick={() => handleSelectTheme(option.value)}
            aria-label={`${option.label} theme`}
            aria-pressed={isSelected}
            title={`${option.label} theme`}
            className={`inline-flex h-7 w-7 items-center justify-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 ${
              isSelected
                ? 'bg-background text-foreground shadow-xs ring-1 ring-border/70'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            <Icon className="h-3.5 w-3.5" />
          </button>
        );
      })}
    </div>
  );
}
