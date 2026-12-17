'use client';

import { useSyncExternalStore } from 'react';

const SERVER_WIDTH = 1280;

function subscribe(onChange: () => void): () => void {
  window.addEventListener('resize', onChange);
  return () => window.removeEventListener('resize', onChange);
}

/** Window width in CSS pixels; updates when the window is resized. */
export function useViewportWidth(): number {
  return useSyncExternalStore(
    subscribe,
    () => window.innerWidth,
    () => SERVER_WIDTH
  );
}
