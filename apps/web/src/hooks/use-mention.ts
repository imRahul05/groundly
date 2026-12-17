'use client';

import { useState, type KeyboardEvent, type RefObject } from 'react';
import {
  filterByQuery,
  findMentionTrigger,
  removeMention,
} from '@/lib/mention';

const MAX_OPTIONS = 8;
const MENU_WIDTH = 288;
const MENU_EDGE = 12;

export interface MentionOption {
  id: string;
  title: string;
  detail: string;
  isSelected: boolean;
}

interface UseMentionOptions {
  value: string;
  onChange: (value: string) => void;
  options: MentionOption[];
  onPick: (documentId: string) => void;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
}

/** Pixel offset of the caret within its line, so the list opens where you are typing. */
function measureCaretLeft(textarea: HTMLTextAreaElement, caret: number): number {
  const style = window.getComputedStyle(textarea);
  const line = textarea.value.slice(0, caret).split('\n').at(-1) ?? '';
  const context = document.createElement('canvas').getContext('2d');
  if (!context) return MENU_EDGE;
  context.font = style.font;
  const width = context.measureText(line).width % Math.max(textarea.clientWidth, 1);
  const left = parseFloat(style.paddingLeft) + width;
  return Math.max(MENU_EDGE, Math.min(left, textarea.clientWidth - MENU_WIDTH - MENU_EDGE));
}

/**
 * Typing "@" in the question box opens a list of documents. Choosing one
 * limits the question to it and removes the typed "@text". An email address,
 * an "@" inside a word and text while an input method is composing never
 * open it.
 */
export function useMention({
  value,
  onChange,
  options: allOptions,
  onPick,
  textareaRef,
}: UseMentionOptions) {
  const [caret, setCaret] = useState(0);
  const [isComposing, setIsComposing] = useState(false);
  const [dismissedStart, setDismissedStart] = useState<number | null>(null);
  const [activeIndex, setActiveIndex] = useState(0);
  const [menuLeft, setMenuLeft] = useState(MENU_EDGE);

  const found = isComposing ? null : findMentionTrigger(value, caret);
  const trigger = found && found.start !== dismissedStart ? found : null;
  const options = trigger
    ? filterByQuery(allOptions, trigger.query).slice(0, MAX_OPTIONS)
    : [];
  const isOpen = trigger !== null && options.length > 0;
  const active = Math.min(activeIndex, Math.max(options.length - 1, 0));

  function syncCaret(textarea: HTMLTextAreaElement) {
    const next = textarea.selectionStart;
    setCaret(next);
    setActiveIndex(0);
    setMenuLeft(measureCaretLeft(textarea, next));
  }

  function pick(option: MentionOption) {
    const textarea = textareaRef.current;
    if (!trigger || !textarea) return;
    const result = removeMention(value, trigger, textarea.selectionStart);
    onChange(result.text);
    onPick(option.id);
    setCaret(result.caret);
    requestAnimationFrame(() => {
      textarea.focus();
      textarea.setSelectionRange(result.caret, result.caret);
    });
  }

  /** True when the key was used by the list and must not reach the textarea. */
  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>): boolean {
    if (event.nativeEvent.isComposing || event.keyCode === 229 || !isOpen) {
      return false;
    }
    const option = options[active];
    switch (event.key) {
      case 'ArrowDown':
        setActiveIndex((active + 1) % options.length);
        break;
      case 'ArrowUp':
        setActiveIndex((active - 1 + options.length) % options.length);
        break;
      case 'Enter':
      case 'Tab':
        if (!option) return false;
        pick(option);
        break;
      case 'Escape':
        event.stopPropagation();
        setDismissedStart(trigger?.start ?? null);
        break;
      default:
        return false;
    }
    event.preventDefault();
    return true;
  }

  return {
    isOpen,
    options,
    activeIndex: active,
    menuLeft,
    pick,
    handleKeyDown,
    handleChange: syncCaret,
    handleSelect: syncCaret,
    handleCompositionStart: () => setIsComposing(true),
    handleCompositionEnd: (textarea: HTMLTextAreaElement) => {
      setIsComposing(false);
      syncCaret(textarea);
    },
  };
}
