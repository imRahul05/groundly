'use client';

import { useEffect, useEffectEvent } from 'react';

interface WorkspaceShortcuts {
  /** Ctrl or Cmd + K: open or close the command palette. Works while typing. */
  onTogglePalette: () => void;
  /** "/": move focus to the question box. */
  onFocusComposer: () => void;
  /** "?": show the list of shortcuts. */
  onShowShortcuts: () => void;
}

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  return (
    target.isContentEditable ||
    target.tagName === 'INPUT' ||
    target.tagName === 'TEXTAREA' ||
    target.tagName === 'SELECT'
  );
}

/** Ctrl/Cmd+K anywhere; the single-key shortcuts only when the reader is not typing. */
export function useWorkspaceShortcuts({
  onTogglePalette,
  onFocusComposer,
  onShowShortcuts,
}: WorkspaceShortcuts): void {
  const handleKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing) {
      return;
    }
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      onTogglePalette();
      return;
    }
    if (
      event.metaKey ||
      event.ctrlKey ||
      event.altKey ||
      isTypingTarget(event.target) ||
      document.querySelector('[role="dialog"], [role="menu"]')
    ) {
      return;
    }
    if (event.key === '/') {
      event.preventDefault();
      onFocusComposer();
    } else if (event.key === '?') {
      event.preventDefault();
      onShowShortcuts();
    }
  });

  useEffect(() => {
    const listener = (event: KeyboardEvent) => handleKeyDown(event);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);
}
