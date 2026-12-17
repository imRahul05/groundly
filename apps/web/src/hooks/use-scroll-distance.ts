'use client';

import { useCallback, useEffect, useState, type RefObject } from 'react';

/** Past this distance from the end, offer a way back to the latest reply. */
const AWAY_DISTANCE_PX = 320;

function getViewport(endRef: RefObject<HTMLElement | null>): HTMLElement | null {
  const viewport = endRef.current?.closest('[data-slot="scroll-area-viewport"]');
  return viewport instanceof HTMLElement ? viewport : null;
}

/**
 * Whether the reader has scrolled well above the end of the chat, and a way
 * to bring them back.
 */
export function useScrollDistance(
  endRef: RefObject<HTMLElement | null>,
  /** Re-measure when the content changes, such as a new message. */
  contentKey: unknown
): { isAwayFromEnd: boolean; scrollToEnd: () => void } {
  const [isAwayFromEnd, setIsAwayFromEnd] = useState(false);

  useEffect(() => {
    const viewport = getViewport(endRef);
    if (!viewport) {
      return;
    }
    const measure = () => {
      const distance =
        viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight;
      setIsAwayFromEnd(distance > AWAY_DISTANCE_PX);
    };
    viewport.addEventListener('scroll', measure, { passive: true });
    // Measured once the layout is in place, not synchronously in the effect.
    const frame = requestAnimationFrame(measure);
    return () => {
      cancelAnimationFrame(frame);
      viewport.removeEventListener('scroll', measure);
    };
  }, [endRef, contentKey]);

  const scrollToEnd = useCallback(() => {
    const viewport = getViewport(endRef);
    if (!viewport) {
      return;
    }
    const prefersReducedMotion = window.matchMedia(
      '(prefers-reduced-motion: reduce)'
    ).matches;
    viewport.scrollTo({
      top: viewport.scrollHeight,
      behavior: prefersReducedMotion ? 'auto' : 'smooth',
    });
  }, [endRef]);

  return { isAwayFromEnd, scrollToEnd };
}
