'use client';

import { useEffect, useEffectEvent, useRef, useState } from 'react';
import type {
  CitationItem,
  DocumentItem,
  DocumentVersionItem,
} from '@groundly/shared';
import {
  getCitationTarget,
  type ViewerTarget,
} from '@/components/documents/document-viewer';
import { useViewportWidth } from '@/hooks/use-viewport-width';
import { readStoredFlag, writeStoredFlag } from '@/lib/safe-storage';

const STORAGE_KEY = 'groundly:source-panel-open';
const LG_BREAKPOINT = 1024;
const SIDEBAR_WIDTH = 288;
/** The chat is never squeezed below this. */
const MIN_CHAT_WIDTH = 480;
const PANEL_MAX_WIDTH = 400;
const PANEL_MIN_WIDTH = 320;

/** Width of the docked panel, or null when the screen has no room for one. */
export function getDockedWidth(viewportWidth: number): number | null {
  if (viewportWidth < LG_BREAKPOINT) return null;
  const room = viewportWidth - SIDEBAR_WIDTH - MIN_CHAT_WIDTH;
  return room < PANEL_MIN_WIDTH ? null : Math.min(PANEL_MAX_WIDTH, room);
}

interface SourceSet {
  sources: CitationItem[];
  question: string | null;
}

/**
 * The source viewer: docked beside the chat when there is room, a sheet
 * otherwise. Remembers whether the dock was open, and gives focus back to
 * whatever opened it when it closes.
 */
export type PanelScope = 'chat' | 'library';

export function useViewerPanel(scope: PanelScope = 'chat') {
  const dockedWidth = getDockedWidth(useViewportWidth());
  const isDocked = dockedWidth !== null;
  const [isDockOpen, setIsDockOpen] = useState<boolean>(
    () => readStoredFlag(STORAGE_KEY) ?? false
  );
  // A target belongs to the page that opened it: the Library's document does
  // not show beside the chat, and the chat's passage returns with the chat.
  const [scoped, setScoped] = useState<{
    scope: PanelScope;
    target: ViewerTarget;
  } | null>(null);
  const target = scoped?.scope === scope ? scoped.target : null;
  const setTarget = (next: ViewerTarget | null) =>
    setScoped(next ? { scope, target: next } : null);
  const [sourceSet, setSourceSet] = useState<SourceSet>({
    sources: [],
    question: null,
  });
  const openerRef = useRef<HTMLElement | null>(null);
  const toggleRef = useRef<HTMLButtonElement | null>(null);

  // In the Library the dock shows only while a document is open in it, and
  // the remembered preference is left alone.
  const isPanelOpen =
    isDocked && (scope === 'library' ? target !== null : isDockOpen);

  function rememberOpener() {
    const active = document.activeElement;
    openerRef.current =
      active instanceof HTMLElement && active !== document.body ? active : null;
  }

  function setDockOpen(next: boolean) {
    if (scope === 'library') return;
    setIsDockOpen(next);
    writeStoredFlag(STORAGE_KEY, next);
  }

  /** Keyboard users land in the panel, so Esc closes it and focus goes back. */
  function focusPanel() {
    requestAnimationFrame(() => {
      document
        .querySelector<HTMLElement>('#source-panel [aria-label="Close source panel"]')
        ?.focus();
    });
  }

  function openCitation(citation: CitationItem, context: SourceSet) {
    rememberOpener();
    setSourceSet(context);
    setTarget(getCitationTarget(citation, context.question));
    if (isDocked) {
      setDockOpen(true);
      focusPanel();
    }
  }

  function openDocument(
    doc: Pick<DocumentItem, 'id' | 'title'>,
    version: Pick<DocumentVersionItem, 'id' | 'versionNumber'>
  ) {
    rememberOpener();
    setTarget({
      documentId: doc.id,
      title: doc.title,
      versionNumber: version.versionNumber,
      start: { versionId: version.id },
      citation: null,
      question: null,
    });
    if (isDocked) setDockOpen(true);
  }

  /** Moves to another passage of the same answer. */
  function openSource(index: number) {
    const citation = sourceSet.sources[index];
    if (citation) setTarget(getCitationTarget(citation, sourceSet.question));
  }

  /** Shows the whole document from its start, in place of the passage. */
  function openWholeDocument(versionId: string) {
    if (!target) return;
    setTarget({
      ...target,
      start: { versionId },
      citation: null,
      question: null,
    });
  }

  /** Forgets the open passage and source list; the open or closed preference stays. */
  function reset() {
    setScoped(null);
    setSourceSet({ sources: [], question: null });
  }

  function close() {
    setTarget(null);
    if (isDocked) setDockOpen(false);
    const opener = openerRef.current;
    requestAnimationFrame(() => {
      (opener?.isConnected ? opener : toggleRef.current)?.focus();
    });
  }

  function toggle() {
    if (isPanelOpen) {
      close();
    } else if (isDocked) {
      rememberOpener();
      setDockOpen(true);
    }
  }

  const handleEscape = useEffectEvent((event: KeyboardEvent) => {
    if (
      event.key !== 'Escape' ||
      event.defaultPrevented ||
      !isPanelOpen ||
      document.querySelector('[role="dialog"], [role="menu"], [role="listbox"]')
    ) {
      return;
    }
    close();
  });

  useEffect(() => {
    const listener = (event: KeyboardEvent) => handleEscape(event);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, []);

  const sourceIndex = target?.citation
    ? sourceSet.sources.findIndex((c) => c.chunkId === target.citation?.chunkId)
    : -1;

  return {
    isDocked,
    dockedWidth,
    isPanelOpen,
    target,
    sources: sourceSet.sources,
    question: sourceSet.question,
    sourceIndex,
    toggleRef,
    openCitation,
    openDocument,
    openSource,
    openWholeDocument,
    close,
    reset,
    toggle,
  };
}
