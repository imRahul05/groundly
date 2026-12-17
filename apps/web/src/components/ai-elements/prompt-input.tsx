'use client';

import { useRef, type FormEvent, type KeyboardEvent } from 'react';
import {
  ArrowUp,
  Loader2,
  Mic,
  Square,
  X,
} from 'lucide-react';
import {
  getModelById,
  type DemoTokenQuota,
  type KeyProvider,
  type ModelId,
  type ReasoningEffort,
  type TokenUsageMetrics,
} from '@groundly/shared';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import type { VoiceMode } from '@/hooks/use-voice-input';
import { ModelSelector, ReasoningSelector } from './model-selector';
import { ContextMeter } from './context-meter';
import { MentionMenu, MENTION_LISTBOX_ID, mentionOptionId } from './mention-menu';
import { useMention, type MentionOption } from '@/hooks/use-mention';

interface PromptInputProps {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onStop: () => void;
  isStreaming: boolean;
  modelId: ModelId;
  onModelChange: (modelId: ModelId) => void;
  reasoningEffort: ReasoningEffort;
  onReasoningChange: (effort: ReasoningEffort) => void;
  isProviderReady: (provider: KeyProvider) => boolean;
  isModelLocked: (modelId: ModelId) => boolean;
  onOpenVault: () => void;
  scopedDocumentTitles: Array<{ id: string; title: string }>;
  onRemoveScopedDoc: (id: string) => void;
  /** Documents that "@" can add to the limit. */
  mentionOptions: MentionOption[];
  onMentionDocument: (documentId: string) => void;
  isRecording: boolean;
  isTranscribing: boolean;
  voiceMode: VoiceMode;
  elapsedSeconds: number;
  audioLevels: number[];
  hasDeepgramKey: boolean;
  onToggleVoice: () => void;
  contextUsage?: TokenUsageMetrics | null;
  chatCostUsd?: number | null;
  /** Shared-key allowance; null unless the chosen model runs on it. */
  freeAllowance?: DemoTokenQuota | null;
}

function formatTimer(seconds: number): string {
  const mins = Math.floor(seconds / 60);
  const secs = seconds % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

export function PromptInput({
  value,
  onChange,
  onSubmit,
  onStop,
  isStreaming,
  modelId,
  onModelChange,
  reasoningEffort,
  onReasoningChange,
  isProviderReady,
  isModelLocked,
  onOpenVault,
  scopedDocumentTitles,
  onRemoveScopedDoc,
  mentionOptions,
  onMentionDocument,
  isRecording,
  isTranscribing,
  voiceMode,
  elapsedSeconds,
  audioLevels,
  hasDeepgramKey,
  onToggleVoice,
  contextUsage = null,
  chatCostUsd = null,
  freeAllowance = null,
}: PromptInputProps) {
  const activeModel = getModelById(modelId);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const mention = useMention({
    value,
    onChange,
    options: mentionOptions,
    onPick: onMentionDocument,
    textareaRef,
  });

  function handleFormSubmit(event: FormEvent) {
    event.preventDefault();
    if (!isStreaming && value.trim().length > 0) {
      if (isRecording) {
        onToggleVoice();
      }
      onSubmit();
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (mention.handleKeyDown(event)) {
      return;
    }
    // Enter that confirms an input-method composition is not a send.
    if (event.nativeEvent.isComposing || event.keyCode === 229) {
      return;
    }
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      if (!isStreaming && value.trim().length > 0) {
        if (isRecording) {
          onToggleVoice();
        }
        onSubmit();
      }
    }
  }

  const voiceModeLabel =
    voiceMode === 'deepgram-live'
      ? 'Deepgram Nova-3 Live'
      : voiceMode === 'deepgram-batch'
        ? 'Recording · Deepgram Nova-3'
        : 'Live Dictation';

  return (
    <form
      onSubmit={handleFormSubmit}
      className={`font-jb relative rounded-2xl border bg-card shadow-sm transition-all ${
        isRecording
          ? 'border-red-500/60 ring-2 ring-red-500/15'
          : 'border-border/90 focus-within:border-foreground/40'
      }`}
    >
      {scopedDocumentTitles.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 border-b border-border/60 px-3.5 py-2">
          <span className="font-jb text-[10px] uppercase tracking-wider text-muted-foreground">
            Scoped:
          </span>
          {scopedDocumentTitles.map((doc) => (
            <Badge
              key={doc.id}
              variant="secondary"
              className="gap-1 pr-1 text-[11px] font-normal"
            >
              <span className="max-w-40 truncate">{doc.title}</span>
              <button
                type="button"
                onClick={() => onRemoveScopedDoc(doc.id)}
                className="rounded-full p-0.5 hover:bg-foreground/10 max-sm:-my-4 max-sm:p-4"
                aria-label={`Remove ${doc.title} filter`}
              >
                <X className="h-2.5 w-2.5" />
              </button>
            </Badge>
          ))}
        </div>
      )}

      {isRecording && (
        <div
          role="status"
          aria-live="polite"
          className="flex items-center justify-between gap-3 border-b border-red-500/20 bg-red-500/[0.04] px-3.5 py-2"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="relative flex h-2.5 w-2.5 shrink-0">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-500 opacity-75" />
              <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-red-500" />
            </span>

            {/* Live Audio-Reactive Waveform Bars */}
            <div
              className="flex h-5 items-center gap-[3px]"
              aria-hidden="true"
            >
              {audioLevels.map((level, idx) => (
                <span
                  key={idx}
                  className="w-[3px] rounded-full bg-red-500/85 transition-[height] duration-75 ease-out dark:bg-red-400"
                  style={{
                    height: `${Math.round(Math.max(4, level * 20))}px`,
                  }}
                />
              ))}
            </div>

            <span className="truncate text-[11px] font-medium text-red-600 dark:text-red-400">
              {voiceModeLabel}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span className="font-jb text-[11px] tabular-nums text-muted-foreground">
              {formatTimer(elapsedSeconds)}
            </span>
            <button
              type="button"
              onClick={onToggleVoice}
              className="inline-flex items-center gap-1 rounded-full bg-red-500 px-2.5 py-0.5 text-[10px] font-medium text-white transition-colors hover:bg-red-600"
            >
              <Square className="h-2.5 w-2.5 fill-current" />
              Done
            </button>
          </div>
        </div>
      )}

      {mention.isOpen && (
        <MentionMenu
          options={mention.options}
          activeIndex={mention.activeIndex}
          left={mention.menuLeft}
          onPick={mention.pick}
        />
      )}

      <Textarea
        ref={textareaRef}
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          mention.handleChange(e.target);
        }}
        onSelect={(e) => mention.handleSelect(e.currentTarget)}
        onCompositionStart={mention.handleCompositionStart}
        onCompositionEnd={(e) => mention.handleCompositionEnd(e.currentTarget)}
        onKeyDown={handleKeyDown}
        role="combobox"
        aria-label="Ask about your documents"
        aria-autocomplete="list"
        aria-haspopup="listbox"
        aria-expanded={mention.isOpen}
        aria-controls={mention.isOpen ? MENTION_LISTBOX_ID : undefined}
        aria-activedescendant={
          mention.isOpen ? mentionOptionId(mention.activeIndex) : undefined
        }
        placeholder={
          isRecording
            ? 'Speak naturally — words appear live here…'
            : 'Ask about your documents…'
        }
        rows={1}
        // 16px on phones: iOS zooms the page when a smaller field is focused.
        className="font-jb min-h-12 max-h-44 resize-none border-0 bg-transparent px-4 pt-3.5 pb-2 text-base shadow-none focus-visible:ring-0 sm:min-h-[60px] sm:text-sm dark:bg-transparent"
      />

      <div className="flex items-center justify-between gap-1 px-2 pb-2 sm:gap-2 sm:px-3 sm:pb-3">
        <div className="flex min-w-0 items-center gap-0.5 sm:gap-1.5">
          <ModelSelector
            modelId={modelId}
            onModelChange={onModelChange}
            isProviderReady={isProviderReady}
            isModelLocked={isModelLocked}
            onOpenVault={onOpenVault}
          />

          {activeModel.supportsReasoning && (
            <ReasoningSelector
              model={activeModel}
              reasoningEffort={reasoningEffort}
              onReasoningChange={onReasoningChange}
            />
          )}
        </div>

        <div className="flex shrink-0 items-center gap-0.5 sm:gap-1.5">
          {isTranscribing && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-border/80 bg-muted/50 px-2.5 py-1 text-[10px] text-muted-foreground">
              <Loader2 className="h-3 w-3 animate-spin" />
              <span className="hidden sm:inline">Refining…</span>
            </span>
          )}

          <ContextMeter
            usage={contextUsage}
            chatCostUsd={chatCostUsd}
            allowance={freeAllowance}
          />

          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  variant={isRecording ? 'destructive' : 'ghost'}
                  size="icon"
                  disabled={isTranscribing || isStreaming}
                  onClick={onToggleVoice}
                  className={`relative size-11 rounded-full transition-all sm:size-8 ${
                    isRecording
                      ? 'ring-4 ring-red-500/20'
                      : ''
                  }`}
                  aria-label={isRecording ? 'Stop dictation' : 'Start voice dictation'}
                />
              }
            >
              {isTranscribing ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : isRecording ? (
                <Square className="h-3 w-3 fill-current" />
              ) : (
                <Mic className="h-4 w-4" />
              )}
            </TooltipTrigger>
            <TooltipContent>
              {isRecording
                ? 'Stop recording'
                : hasDeepgramKey
                  ? 'Live voice dictation (Deepgram nova-3)'
                  : 'Live voice dictation (Browser Speech — add Deepgram key for nova-3)'}
            </TooltipContent>
          </Tooltip>

          {isStreaming ? (
            <Button
              type="button"
              size="icon"
              variant="secondary"
              onClick={onStop}
              className="ml-1 size-11 rounded-full sm:ml-0 sm:size-8"
              aria-label="Stop generating"
            >
              <Square className="h-3.5 w-3.5 fill-current" />
            </Button>
          ) : (
            <Button
              type="submit"
              size="icon"
              disabled={value.trim().length === 0}
              className="ml-1 size-11 rounded-full sm:ml-0 sm:size-8"
              aria-label="Send message"
            >
              <ArrowUp className="h-4 w-4" />
            </Button>
          )}
        </div>
      </div>
    </form>
  );
}
