'use client';

import Link from 'next/link';
import {
  BarChart3,
  CircleHelp,
  FileText,
  KeyRound,
  LogOut,
  MoonStar,
  Ellipsis,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import { LEGAL_PATHS } from '@/components/legal/legal-page';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';

interface ProfileMenuProps {
  email: string;
  name: string;
  onOpenKeys: () => void;
  onOpenUsage: () => void;
  onOpenAppearance: () => void;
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
  onOpenUsage,
  onOpenAppearance,
  onOpenGuide,
  onOpenShortcuts,
  onLogout,
  onDeleteAccount,
}: ProfileMenuProps) {
  const initial = (name || email).trim().charAt(0).toUpperCase() || '?';

  const hasName = name.trim().length > 0;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`Account menu for ${email}`}
        className="flex min-h-11 w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50 aria-expanded:bg-muted"
      >
        <span
          aria-hidden="true"
          className="flex size-8 shrink-0 items-center justify-center rounded-full bg-foreground font-mono text-xs font-semibold text-background"
        >
          {initial}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-prose text-[13px] leading-tight">
            {hasName ? name : email}
          </span>
          {hasName && (
            <span className="block truncate font-prose text-[11.5px] leading-tight text-muted-foreground">
              {email}
            </span>
          )}
        </span>
        <Ellipsis aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" className="w-64">
        <DropdownMenuItem onClick={onOpenKeys}>
          <KeyRound aria-hidden="true" />
          API keys
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onOpenUsage}>
          <BarChart3 aria-hidden="true" />
          Usage
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onOpenAppearance}>
          <MoonStar aria-hidden="true" />
          Appearance
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onOpenGuide}>
          <CircleHelp aria-hidden="true" />
          Quick start
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onOpenShortcuts}>
          <SlidersHorizontal aria-hidden="true" />
          Keyboard shortcuts
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem render={<Link href={LEGAL_PATHS.PRIVACY} />} className="min-h-11 text-xs text-muted-foreground sm:min-h-0">
          <ShieldCheck aria-hidden="true" />
          Privacy
        </DropdownMenuItem>
        <DropdownMenuItem render={<Link href={LEGAL_PATHS.TERMS} />} className="min-h-11 text-xs text-muted-foreground sm:min-h-0">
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
