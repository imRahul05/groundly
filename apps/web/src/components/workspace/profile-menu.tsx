'use client';

import Link from 'next/link';
import { useTheme } from 'next-themes';
import {
  BookOpen,
  Check,
  ChevronsUpDown,
  FileText,
  Keyboard,
  KeyRound,
  LogOut,
  Monitor,
  Moon,
  ShieldCheck,
  Sun,
  Trash2,
  type LucideIcon,
} from 'lucide-react';
import { LEGAL_PATHS } from '@/components/legal/legal-page';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

const THEME_CHOICES: ReadonlyArray<{ value: string; label: string; icon: LucideIcon }> = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'system', label: 'System', icon: Monitor },
];

interface ProfileMenuProps {
  email: string;
  name: string;
  onOpenKeys: () => void;
  onOpenGuide: () => void;
  onOpenShortcuts: () => void;
  onLogout: () => void;
  onDeleteAccount: () => void;
}

/** Account button at the bottom of the sidebar. */
export function ProfileMenu({
  email,
  name,
  onOpenKeys,
  onOpenGuide,
  onOpenShortcuts,
  onLogout,
  onDeleteAccount,
}: ProfileMenuProps) {
  const { theme, setTheme } = useTheme();
  const initial = (name || email).trim().charAt(0).toUpperCase() || '?';

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`Account menu for ${email}`}
        className="flex min-h-11 w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50 aria-expanded:bg-muted"
      >
        <span
          aria-hidden="true"
          className="flex size-7 shrink-0 items-center justify-center rounded-full bg-foreground font-mono text-xs font-semibold text-background"
        >
          {initial}
        </span>
        <span className="min-w-0 flex-1 truncate font-prose text-[13px]">
          {name || email}
        </span>
        <ChevronsUpDown aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" className="w-64">
        <DropdownMenuLabel className="truncate font-prose">{email}</DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={onOpenKeys}>
          <KeyRound aria-hidden="true" />
          API keys
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onOpenGuide}>
          <BookOpen aria-hidden="true" />
          Quick-start guide
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onOpenShortcuts}>
          <Keyboard aria-hidden="true" />
          Keyboard shortcuts
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>Theme</DropdownMenuLabel>
        {THEME_CHOICES.map(({ value, label, icon: Icon }) => (
          <DropdownMenuItem key={value} onClick={() => setTheme(value)}>
            <Icon aria-hidden="true" />
            {label}
            {theme === value && <Check aria-label="Current theme" className="ml-auto" />}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem render={<Link href={LEGAL_PATHS.PRIVACY} />}>
          <ShieldCheck aria-hidden="true" />
          Privacy
        </DropdownMenuItem>
        <DropdownMenuItem render={<Link href={LEGAL_PATHS.TERMS} />}>
          <FileText aria-hidden="true" />
          Terms
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={onLogout}>
          <LogOut aria-hidden="true" />
          Sign out
        </DropdownMenuItem>
        <DropdownMenuItem variant="destructive" onClick={onDeleteAccount}>
          <Trash2 aria-hidden="true" />
          Delete account
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
