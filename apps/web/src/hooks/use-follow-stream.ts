'use client';

import { useEffect, type RefObject } from 'react';

/** How close to the end still counts as "reading the latest line". */
const FOLLOW_DISTANCE_PX = 80;
/** Sources and action buttons appear just after the last word. */
const SETTLE_MS = 400;
/** A scroll this soon after input was caused by the reader. */
const INPUT_WINDOW_MS = 500;
const SCROLL_UP_KEYS = ['ArrowUp', 'PageUp', 'Home'];

/**
 * Keeps the end of a chat in view while a reply streams. Scrolling up stops
 * it, scrolling back to the end resumes it.
 */
export function useFollowStream(
  endRef: RefObject<HTMLElement | null>,
  isStreaming: boolean
): void {
  useEffect(() => {
    const end = endRef.current;
    const content = end?.parentElement;
    const viewport = end?.closest('[data-slot="scroll-area-viewport"]');
    const scrollArea = viewport?.parentElement;
    if (!isStreaming || !content || !viewport || !scrollArea) {
      return;
    }

    // Only real input stops following. Scroll events alone cannot tell a
    // reader from the timeline folding, which also moves the scroll position.
    let isFollowing = true;
    let lastInputAt = 0;
    const controller = new AbortController();
    const options = { passive: true, signal: controller.signal };
    const stopFollowing = (): void => {
      isFollowing = false;
    };
    scrollArea.addEventListener(
      'wheel',
      (event) => {
        if (event.deltaY < 0) stopFollowing();
        else lastInputAt = Date.now();
      },
      options
    );
    scrollArea.addEventListener(
      'touchmove',
      () => {
        stopFollowing();
        lastInputAt = Date.now();
      },
      options
    );
    scrollArea.addEventListener(
      'keydown',
      (event) => {
        if (SCROLL_UP_KEYS.includes(event.key)) stopFollowing();
        else lastInputAt = Date.now();
      },
      options
    );
    scrollArea.addEventListener(
      'pointerdown',
      (event) => {
        const isOnScrollbar =
          event.target instanceof Node && !viewport.contains(event.target);
        if (isOnScrollbar) stopFollowing();
      },
      options
    );

    let lastTop = viewport.scrollTop;
    viewport.addEventListener(
      'scroll',
      () => {
        const distance =
          viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight;
        const isReaderScroll = Date.now() - lastInputAt < INPUT_WINDOW_MS;
        if (
          isReaderScroll &&
          viewport.scrollTop > lastTop &&
          distance < FOLLOW_DISTANCE_PX
        ) {
          isFollowing = true;
        }
        lastTop = viewport.scrollTop;
      },
      options
    );

    const observer = new ResizeObserver(() => {
      if (isFollowing) {
        viewport.scrollTop = viewport.scrollHeight;
      }
    });
    observer.observe(content);

    return () => {
      setTimeout(() => {
        observer.disconnect();
        controller.abort();
      }, SETTLE_MS);
    };
  }, [endRef, isStreaming]);
}
