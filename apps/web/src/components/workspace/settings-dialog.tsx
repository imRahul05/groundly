'use client';

import type { ReactNode } from 'react';
import {
  BarChart3,
  ChevronLeft,
  ChevronRight,
  Eye,
  HelpCircle,
  KeyRound,
  LogOut,
  MoonStar,
  Plug,
  SlidersHorizontal,
  Trash2,
  UserRound,
  X,
  type LucideIcon,
} from 'lucide-react';
import type { DemoTokenQuota } from '@groundly/shared';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@/components/ui/dialog';
import { formatTokens, getAllowance } from '@/lib/usage-summary';
import { cn } from '@/lib/utils';

export const SETTINGS_SECTIONS = {
  HOME: 'home',
  KEYS: 'keys',
  VISION: 'vision',
  ACCESS: 'access',
  USAGE: 'usage',
  APPEARANCE: 'appearance',
  SHORTCUTS: 'shortcuts',
  ACCOUNT: 'account',
} as const;

export type SettingsSection =
  (typeof SETTINGS_SECTIONS)[keyof typeof SETTINGS_SECTIONS];

export type SettingsPanelSection = Exclude<
  SettingsSection,
  typeof SETTINGS_SECTIONS.HOME
>;

const SECTIONS: ReadonlyArray<{
  id: SettingsPanelSection;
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
    id: SETTINGS_SECTIONS.VISION,
    label: 'Vision & images',
    description:
      'Control how Groundly reads attached images — directly on vision models or via the Vision Sub-Agent.',
    icon: Eye,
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
  /** The open section, `'home'` for mobile menu root, or null when closed. */
  section: SettingsSection | null;
  onSectionChange: (section: SettingsSection | null) => void;
  /** Content of each section; only the open one is mounted. */
  panels: Record<SettingsPanelSection, ReactNode>;
  user: { name: string; email: string };
  allowance: DemoTokenQuota | null;
  onOpenGuide: () => void;
  onLogout: () => void;
}

/**
 * One window for account settings.
 * - On phones (< sm): full-screen ChatGPT-style native grouped menu with smooth
 *   drill-in and a `‹ Settings` back button (no clipped horizontal tabs).
 * - On tablets/desktops (sm+): two-column modal with persistent left rail.
 */
export function SettingsDialog({
  section,
  onSectionChange,
  panels,
  user,
  allowance,
  onOpenGuide,
  onLogout,
}: SettingsDialogProps) {
  const isMobileHome = section === SETTINGS_SECTIONS.HOME;
  const active =
    SECTIONS.find((item) => item.id === section) ?? SECTIONS[0];
  const free = allowance ? getAllowance(allowance) : null;
  const initial = (user.name.trim()[0] ?? user.email.trim()[0] ?? 'U').toUpperCase();

  return (
    <Dialog
      open={section !== null}
      onOpenChange={(open) => {
        if (!open) onSectionChange(null);
      }}
    >
      <DialogContent
        showCloseButton={false}
        className="flex h-dvh w-screen max-w-none flex-col gap-0 overflow-hidden rounded-none border-0 bg-rail p-0 ring-0 sm:grid sm:h-[min(600px,calc(100dvh-24px))] sm:w-[min(860px,calc(100vw-24px))] sm:max-w-none sm:grid-cols-[200px_minmax(0,1fr)] sm:grid-rows-1 sm:rounded-[18px] sm:bg-popover sm:ring-1 sm:ring-foreground/10"
      >
        {/* ================= MOBILE (< sm): Full-screen native drill-in ================= */}
        <div className="flex min-h-0 flex-1 flex-col sm:hidden">
          <div className="flex h-[54px] shrink-0 items-center justify-between border-b border-line/70 bg-rail px-3">
            {isMobileHome ? (
              <DialogTitle className="pl-1 font-sans text-base font-semibold tracking-tight text-foreground">
                Settings
              </DialogTitle>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => onSectionChange(SETTINGS_SECTIONS.HOME)}
                  className="inline-flex h-9 items-center gap-0.5 rounded-lg pr-2 pl-1 text-sm font-medium text-foreground transition-colors hover:bg-sunk"
                >
                  <ChevronLeft className="size-[18px]" />
                  <span>Settings</span>
                </button>
                <DialogTitle className="truncate font-sans text-[15px] font-semibold tracking-tight text-foreground">
                  {active.label}
                </DialogTitle>
              </>
            )}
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
              <X className="size-[18px]" />
            </DialogClose>
          </div>

          <DialogDescription className="sr-only">
            {isMobileHome
              ? 'Manage your Groundly API keys, usage, appearance, and account.'
              : active.description || active.label}
          </DialogDescription>

          {isMobileHome ? (
            <div className="min-h-0 flex-1 overflow-y-auto px-4 pt-5 pb-8">
              {/* Centered Profile Hero */}
              <div className="mb-6 flex flex-col items-center text-center">
                <div
                  aria-hidden="true"
                  className="mb-2.5 flex size-14 items-center justify-center rounded-full bg-foreground text-xl font-bold text-background"
                >
                  {initial}
                </div>
                <p className="text-[17px] font-semibold tracking-tight text-foreground">
                  {user.name}
                </p>
                <p className="mt-0.5 text-[13px] text-muted-foreground">
                  {user.email}
                </p>
                {free && (
                  <button
                    type="button"
                    onClick={() => onSectionChange(SETTINGS_SECTIONS.USAGE)}
                    className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-warn/35 bg-warn-soft px-3 py-1 text-xs font-medium text-warn transition-colors hover:border-warn/60"
                  >
                    <span className="size-1.5 rounded-full bg-warn" />
                    <span className="font-mono tabular-nums">
                      {formatTokens(free.used)} / {formatTokens(free.limit)}
                    </span>
                    <span>free · Add your key</span>
                  </button>
                )}
              </div>

              {/* Workspace group */}
              <p className="mb-1.5 ml-3 text-[11.5px] font-medium text-muted-foreground">
                Workspace
              </p>
              <div className="mb-5 overflow-hidden rounded-2xl border border-line/80 bg-card">
                <MobileSettingsRow
                  icon={KeyRound}
                  label="API keys"
                  value={free ? 'Starter' : undefined}
                  showDot={Boolean(free)}
                  onClick={() => onSectionChange(SETTINGS_SECTIONS.KEYS)}
                />
                <MobileSettingsRow
                  icon={BarChart3}
                  label="Usage"
                  value={free ? formatTokens(free.used) : undefined}
                  monoValue
                  onClick={() => onSectionChange(SETTINGS_SECTIONS.USAGE)}
                />
                <MobileSettingsRow
                  icon={Plug}
                  label="Access keys"
                  value="MCP"
                  onClick={() => onSectionChange(SETTINGS_SECTIONS.ACCESS)}
                  isLast
                />
              </div>

              {/* App group */}
              <p className="mb-1.5 ml-3 text-[11.5px] font-medium text-muted-foreground">
                App
              </p>
              <div className="mb-5 overflow-hidden rounded-2xl border border-line/80 bg-card">
                <MobileSettingsRow
                  icon={MoonStar}
                  label="Appearance"
                  onClick={() => onSectionChange(SETTINGS_SECTIONS.APPEARANCE)}
                />
                <MobileSettingsRow
                  icon={HelpCircle}
                  label="How Groundly works"
                  onClick={() => {
                    onSectionChange(null);
                    onOpenGuide();
                  }}
                  isLast
                />
              </div>

              {/* Account / Session group */}
              <div className="overflow-hidden rounded-2xl border border-line/80 bg-card">
                <MobileSettingsRow
                  icon={LogOut}
                  label="Sign out"
                  hideChevron
                  onClick={() => {
                    onSectionChange(null);
                    onLogout();
                  }}
                />
                <MobileSettingsRow
                  icon={Trash2}
                  label="Delete account"
                  destructive
                  onClick={() => onSectionChange(SETTINGS_SECTIONS.ACCOUNT)}
                  isLast
                />
              </div>
            </div>
          ) : (
            <section className="min-h-0 flex-1 overflow-y-auto px-4 pt-4 pb-8">
              {active.description && (
                <p className="mb-4 text-[13px] leading-relaxed text-muted-foreground">
                  {active.description}
                </p>
              )}
              <div className="rounded-2xl border border-line/80 bg-card p-4">
                {panels[active.id]}
              </div>
            </section>
          )}
        </div>

        {/* ================= DESKTOP (sm+): Two-column modal ================= */}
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
          className="hidden flex-col gap-0.5 border-r border-line bg-rail px-2.5 py-4 sm:flex"
        >
          <h2 className="mx-2.5 mt-0.5 mb-3 text-[15px] font-semibold">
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
                  'flex h-10 shrink-0 items-center gap-2.5 rounded-[10px] border border-transparent px-2.5 text-left text-sm whitespace-nowrap outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring/60',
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

        <section className="hidden min-h-0 min-w-0 overflow-y-auto px-6 py-[22px] sm:block">
          <h3 className="mb-1 font-sans text-xl font-semibold tracking-[-0.01em]">
            {active.label}
          </h3>
          {active.description && (
            <p className="mb-[18px] text-sm text-muted-foreground">
              {active.description}
            </p>
          )}
          {panels[active.id]}
        </section>
      </DialogContent>
    </Dialog>
  );
}

interface MobileSettingsRowProps {
  icon: LucideIcon;
  label: string;
  value?: string;
  monoValue?: boolean;
  showDot?: boolean;
  destructive?: boolean;
  hideChevron?: boolean;
  isLast?: boolean;
  onClick: () => void;
}

function MobileSettingsRow({
  icon: Icon,
  label,
  value,
  monoValue = false,
  showDot = false,
  destructive = false,
  hideChevron = false,
  isLast = false,
  onClick,
}: MobileSettingsRowProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'relative flex w-full items-center gap-3.5 px-4 py-3.5 text-left transition-colors hover:bg-sunk active:bg-sunk',
        destructive ? 'text-destructive' : 'text-foreground',
      )}
    >
      <Icon
        aria-hidden="true"
        className={cn(
          'size-[18px] shrink-0',
          destructive ? 'text-destructive' : 'text-foreground/80',
        )}
      />
      <span className="flex-1 text-[14.5px] font-medium">{label}</span>
      {value && (
        <span
          className={cn(
            'inline-flex items-center gap-1.5 text-[13px] text-muted-foreground',
            monoValue && 'font-mono tabular-nums',
          )}
        >
          {showDot && <span className="size-1.5 rounded-full bg-emerald-500" />}
          {value}
        </span>
      )}
      {!hideChevron && (
        <ChevronRight
          aria-hidden="true"
          className="size-4 shrink-0 text-faint"
        />
      )}
      {!isLast && (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute right-0 bottom-0 left-[46px] h-px bg-line/80"
        />
      )}
    </button>
  );
}
