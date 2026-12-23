'use client';

import {
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type KeyboardEvent,
} from 'react';
import {
  ArrowUp,
  FileUp,
  Globe,
  ImagePlus,
  Link2,
  Loader2,
  Mic,
  Plus,
  Square,
  X,
} from 'lucide-react';
import {
  ALLOWED_CHAT_IMAGE_TYPES,
  getModelById,
  type ChatImageAttachment,
  type KeyProvider,
  type ModelId,
  type ReasoningEffort,
  type TokenUsageMetrics,
  type VisionMode,
} from '@groundly/shared';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';
import { UPLOAD_ACCEPT } from '@/hooks/use-document-upload';
import { getVisionAttachmentCapability } from '@/lib/vision-settings';
import type { VoiceMode } from '@/hooks/use-voice-input';
import { ModelSelector, ReasoningSelector } from './model-selector';
import { MobileComposerSheet } from './mobile-composer-sheet';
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
  /** Free tokens this chat took; null unless it runs on the shared key. */
  chatFreeTokens?: number | null;
  attachedImages?: readonly ChatImageAttachment[];
  onAddImageFiles?: (files: FileList) => void;
  onRemoveImage?: (id: string) => void;
  referenceUrls?: readonly string[];
  onAddReferenceUrl?: (url: string) => boolean;
  onRemoveReferenceUrl?: (url: string) => void;
  isWebSearchEnabled?: boolean;
  onToggleWebSearch?: () => void;
  onUploadDocumentFile?: (file: File) => void;
  isUploadingDocument?: boolean;
  visionMode?: VisionMode;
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
  chatFreeTokens = null,
  attachedImages = [],
  onAddImageFiles,
  onRemoveImage,
  referenceUrls = [],
  onAddReferenceUrl,
  onRemoveReferenceUrl,
  isWebSearchEnabled = false,
  onToggleWebSearch,
  onUploadDocumentFile,
  isUploadingDocument = false,
  visionMode = 'auto',
}: PromptInputProps) {
  const activeModel = getModelById(modelId);
  const visionCapability = getVisionAttachmentCapability(modelId, visionMode);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const docInputRef = useRef<HTMLInputElement | null>(null);
  const [isUrlInputOpen, setIsUrlInputOpen] = useState(false);
  const [urlDraft, setUrlDraft] = useState('');
  const [isMobileSheetOpen, setIsMobileSheetOpen] = useState(false);
  const canSubmit =
    value.trim().length > 0 ||
    attachedImages.length > 0 ||
    referenceUrls.length > 0;
  const mention = useMention({
    value,
    onChange,
    options: mentionOptions,
    onPick: onMentionDocument,
    textareaRef,
  });

  function handleFormSubmit(event: FormEvent) {
    event.preventDefault();
    if (!isStreaming && canSubmit) {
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
      if (!isStreaming && canSubmit) {
        if (isRecording) {
          onToggleVoice();
        }
        onSubmit();
      }
    }
  }

  function handleImageInputChange(event: ChangeEvent<HTMLInputElement>) {
    if (event.target.files && event.target.files.length > 0) {
      onAddImageFiles?.(event.target.files);
    }
    event.target.value = '';
  }

  function handleDocInputChange(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (file) {
      onUploadDocumentFile?.(file);
    }
    event.target.value = '';
  }

  function handleConfirmReferenceUrl() {
    if (!urlDraft.trim()) return;
    if (onAddReferenceUrl?.(urlDraft)) {
      setUrlDraft('');
      setIsUrlInputOpen(false);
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
      className={`font-jb relative rounded-[26px] border bg-card shadow-sm transition-all sm:rounded-2xl ${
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

      {attachedImages.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-b border-border/70 px-3 py-2">
          {attachedImages.map((img) => (
            <div
              key={img.id}
              className="group relative flex items-center gap-2 rounded-lg border border-border/80 bg-muted/40 p-1 pr-2"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={img.dataUrl}
                alt={img.filename}
                className="size-9 rounded object-cover"
              />
              <span className="max-w-32 truncate font-mono text-[11px] text-foreground">
                {img.filename}
              </span>
              <button
                type="button"
                onClick={() => onRemoveImage?.(img.id)}
                className="rounded-full p-0.5 text-muted-foreground hover:bg-foreground/10 hover:text-foreground"
                aria-label={`Remove ${img.filename}`}
              >
                <X className="size-3" />
              </button>
            </div>
          ))}
          <span className="font-mono text-[10px] text-muted-foreground">
            {visionCapability.helperLabel}
          </span>
        </div>
      )}

      {referenceUrls.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 border-b border-border/70 px-3 py-1.5">
          <span className="font-mono text-[10px] tracking-wider uppercase text-muted-foreground">
            Links:
          </span>
          {referenceUrls.map((url) => (
            <Badge
              key={url}
              variant="secondary"
              className="gap-1 pr-1 text-[11px] font-normal"
            >
              <Link2 className="size-3 shrink-0 text-blue-600 dark:text-blue-400" />
              <span className="max-w-52 truncate font-mono">{url}</span>
              <button
                type="button"
                onClick={() => onRemoveReferenceUrl?.(url)}
                className="rounded-full p-0.5 hover:bg-foreground/10"
                aria-label={`Remove ${url}`}
              >
                <X className="size-2.5" />
              </button>
            </Badge>
          ))}
        </div>
      )}

      {isUrlInputOpen && (
        <div className="flex items-center gap-2 border-b border-border/70 bg-muted/25 px-3 py-2">
          <Link2 className="size-3.5 shrink-0 text-muted-foreground" />
          <Input
            type="url"
            value={urlDraft}
            onChange={(e) => setUrlDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleConfirmReferenceUrl();
              } else if (e.key === 'Escape') {
                setIsUrlInputOpen(false);
              }
            }}
            placeholder="https://example.com/docs/page"
            className="h-8 flex-1 text-xs"
            autoFocus
          />
          <Button
            type="button"
            size="sm"
            variant="secondary"
            className="h-8 text-xs"
            onClick={handleConfirmReferenceUrl}
          >
            Add
          </Button>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="size-7"
            onClick={() => setIsUrlInputOpen(false)}
            aria-label="Close link input"
          >
            <X className="size-3.5" />
          </Button>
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

      <div className="flex items-end gap-1.5 px-1.5 py-1.5 sm:block sm:p-0">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          disabled={isStreaming || isUploadingDocument}
          onClick={() => setIsMobileSheetOpen(true)}
          className="relative size-9 shrink-0 rounded-full border border-border/80 bg-muted/50 sm:hidden"
          aria-label="Open attachments, web search, model and reasoning"
        >
          {isUploadingDocument ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <Plus className="size-4" />
          )}
          {isWebSearchEnabled && (
            <span
              aria-hidden="true"
              className="absolute top-0 right-0 size-2.5 rounded-full border-2 border-card bg-blue-500"
            />
          )}
        </Button>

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
          className="font-jb min-h-9 max-h-36 min-w-0 flex-1 resize-none border-0 bg-transparent px-1.5 py-2 text-base shadow-none focus-visible:ring-0 sm:min-h-[60px] sm:max-h-44 sm:w-full sm:flex-none sm:px-4 sm:pt-3.5 sm:pb-2 sm:text-sm dark:bg-transparent"
        />

        {/* Mobile single-row right controls: Context ring, Voice, Send/Stop */}
        <div className="flex shrink-0 items-center gap-0.5 sm:hidden">
          <ContextMeter
            usage={contextUsage}
            chatCostUsd={chatCostUsd}
            chatFreeTokens={chatFreeTokens}
          />

          <Button
            type="button"
            variant={isRecording ? 'destructive' : 'ghost'}
            size="icon"
            disabled={isTranscribing || isStreaming}
            onClick={onToggleVoice}
            className={`relative size-9 rounded-full transition-all ${
              isRecording ? 'ring-4 ring-red-500/20' : ''
            }`}
            aria-label={isRecording ? 'Stop dictation' : 'Start voice dictation'}
          >
            {isTranscribing ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : isRecording ? (
              <Square className="h-3 w-3 fill-current" />
            ) : (
              <Mic className="h-4 w-4" />
            )}
          </Button>

          {isStreaming ? (
            <Button
              type="button"
              size="icon"
              variant="secondary"
              onClick={onStop}
              className="size-9 rounded-full"
              aria-label="Stop generating"
            >
              <Square className="h-3.5 w-3.5 fill-current" />
            </Button>
          ) : (
            <Button
              type="submit"
              size="icon"
              disabled={!canSubmit}
              className="size-9 rounded-full"
              aria-label="Send message"
            >
              <ArrowUp className="h-4 w-4" />
            </Button>
          )}
        </div>
      </div>

      <MobileComposerSheet
        open={isMobileSheetOpen}
        onOpenChange={setIsMobileSheetOpen}
        modelId={modelId}
        onModelChange={onModelChange}
        reasoningEffort={reasoningEffort}
        onReasoningChange={onReasoningChange}
        isProviderReady={isProviderReady}
        isModelLocked={isModelLocked}
        onOpenVault={onOpenVault}
        isWebSearchEnabled={isWebSearchEnabled}
        onToggleWebSearch={onToggleWebSearch}
        canAttachImage={visionCapability.canAttach}
        hasImageAction={Boolean(onAddImageFiles)}
        hasDocumentAction={Boolean(onUploadDocumentFile)}
        hasLinkAction={Boolean(onAddReferenceUrl)}
        onPickImage={() => imageInputRef.current?.click()}
        onPickDocument={() => docInputRef.current?.click()}
        onOpenLinkInput={() => setIsUrlInputOpen(true)}
        isDisabled={isStreaming || isUploadingDocument}
      />

      <input
        ref={imageInputRef}
        type="file"
        accept={ALLOWED_CHAT_IMAGE_TYPES.join(',')}
        multiple
        onChange={handleImageInputChange}
        className="hidden"
        aria-hidden="true"
      />
      <input
        ref={docInputRef}
        type="file"
        accept={UPLOAD_ACCEPT}
        onChange={handleDocInputChange}
        className="hidden"
        aria-hidden="true"
      />

      {/* Desktop & tablet toolbar: completely unchanged */}
      <div className="hidden items-center justify-between gap-2 px-3 pb-3 sm:flex">
        <div className="flex min-w-0 items-center gap-0.5 sm:gap-1.5">
          {(onAddImageFiles || onUploadDocumentFile) && (
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    disabled={isStreaming || isUploadingDocument}
                    className="size-11 shrink-0 rounded-full sm:size-8"
                    aria-label="Add image or document"
                  />
                }
              >
                {isUploadingDocument ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <Plus className="size-4" />
                )}
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" side="top" className="w-56">
                {onAddImageFiles && (
                  <DropdownMenuItem
                    disabled={!visionCapability.canAttach}
                    onClick={() => imageInputRef.current?.click()}
                  >
                    <ImagePlus className="size-4" />
                    <div className="flex flex-col">
                      <span>Attach image</span>
                      <span className="text-[11px] text-muted-foreground">
                        {visionCapability.canAttach
                          ? visionCapability.helperLabel
                          : 'Disabled in Direct mode for this model'}
                      </span>
                    </div>
                  </DropdownMenuItem>
                )}
                {onUploadDocumentFile && (
                  <DropdownMenuItem
                    onClick={() => docInputRef.current?.click()}
                  >
                    <FileUp className="size-4" />
                    <div className="flex flex-col">
                      <span>Upload document</span>
                      <span className="text-[11px] text-muted-foreground">
                        PDF, DOCX, CSV, or Markdown
                      </span>
                    </div>
                  </DropdownMenuItem>
                )}
                {onAddReferenceUrl && (
                  <DropdownMenuItem
                    onClick={() => setIsUrlInputOpen(true)}
                  >
                    <Link2 className="size-4" />
                    <div className="flex flex-col">
                      <span>Add reference link</span>
                      <span className="text-[11px] text-muted-foreground">
                        Fetch & read any public URL
                      </span>
                    </div>
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          )}

          {onToggleWebSearch && (
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    type="button"
                    variant={isWebSearchEnabled ? 'secondary' : 'ghost'}
                    size="sm"
                    disabled={isStreaming}
                    onClick={onToggleWebSearch}
                    className={`h-11 gap-1.5 rounded-full px-2.5 text-xs sm:h-8 ${
                      isWebSearchEnabled
                        ? 'border border-blue-500/40 bg-blue-500/10 text-blue-600 dark:text-blue-400'
                        : 'text-muted-foreground'
                    }`}
                    aria-pressed={isWebSearchEnabled}
                    aria-label="Toggle live web and docs search"
                  />
                }
              >
                <Globe className="size-3.5" />
                <span className="hidden sm:inline">Web</span>
              </TooltipTrigger>
              <TooltipContent>
                {isWebSearchEnabled
                  ? 'Web & Context7 Docs search ON (Exa → Tavily → Firecrawl)'
                  : 'Enable live Web & Context7 Docs search'}
              </TooltipContent>
            </Tooltip>
          )}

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
            chatFreeTokens={chatFreeTokens}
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
              disabled={!canSubmit}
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
