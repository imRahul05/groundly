'use client';

import {
  BarChart3,
  CircleHelp,
  KeyRound,
  LogOut,
  MoonStar,
  Ellipsis,
  SlidersHorizontal,
} from 'lucide-react';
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
}: ProfileMenuProps) {
  const initial = (name || email).trim().charAt(0).toUpperCase() || '?';

  const hasName = name.trim().length > 0;

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={`Account menu for ${email}`}
        className="flex min-h-11 w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left outline-none transition-colors hover:bg-sunk focus-visible:ring-2 focus-visible:ring-ring/50 aria-expanded:bg-sunk"
      >
        <span
          aria-hidden="true"
          className="flex size-8 shrink-0 items-center justify-center rounded-full bg-foreground font-mono text-xs font-semibold text-background"
        >
          {initial}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm leading-tight font-medium">
            {hasName ? name : email}
          </span>
          {hasName && (
            <span className="block truncate text-[12.5px] leading-tight text-faint">
              {email}
            </span>
          )}
        </span>
        <Ellipsis aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" className="w-[var(--anchor-width)] min-w-56">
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
        <DropdownMenuItem onClick={onLogout}>
          <LogOut aria-hidden="true" />
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
