'use client';

import type { FormEvent, KeyboardEvent } from 'react';
import {
  ArrowUp,
  Brain,
  Loader2,
  Mic,
  MicOff,
  Square,
  X,
} from 'lucide-react';
import {
  MODEL_CATALOG,
  REASONING_EFFORTS,
  type KeyProvider,
  type ReasoningEffort,
} from '@verilens/shared';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip';

interface PromptInputProps {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  onStop: () => void;
  isStreaming: boolean;
  modelId: string;
  onModelChange: (modelId: string) => void;
  reasoningEffort: ReasoningEffort;
  onReasoningChange: (effort: ReasoningEffort) => void;
  isProviderReady: (provider: KeyProvider) => boolean;
  scopedDocumentTitles: Array<{ id: string; title: string }>;
  onRemoveScopedDoc: (id: string) => void;
  isRecording: boolean;
  isTranscribing: boolean;
  hasDeepgramKey: boolean;
  onToggleVoice: () => void;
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
  scopedDocumentTitles,
  onRemoveScopedDoc,
  isRecording,
  isTranscribing,
  hasDeepgramKey,
  onToggleVoice,
}: PromptInputProps) {
  const activeModel =
    MODEL_CATALOG.find((m) => m.id === modelId) ?? MODEL_CATALOG[0]!;

  function handleFormSubmit(event: FormEvent) {
    event.preventDefault();
    if (!isStreaming && value.trim().length > 0) {
      onSubmit();
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      if (!isStreaming && value.trim().length > 0) {
        onSubmit();
      }
    }
  }

  return (
    <form
      onSubmit={handleFormSubmit}
      className="rounded-2xl border border-border/90 bg-card shadow-sm transition-colors focus-within:border-foreground/40"
    >
      {scopedDocumentTitles.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 border-b border-border/60 px-3.5 py-2">
          <span className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">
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
                className="rounded-full p-0.5 hover:bg-foreground/10"
                aria-label={`Remove ${doc.title} filter`}
              >
                <X className="h-2.5 w-2.5" />
              </button>
            </Badge>
          ))}
        </div>
      )}

      <Textarea
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={handleKeyDown}
        placeholder="Ask a question about your active documents (tables, clauses, numbers)…"
        rows={2}
        className="min-h-[60px] max-h-44 resize-none border-0 bg-transparent px-4 pt-3.5 pb-2 text-sm shadow-none focus-visible:ring-0"
      />

      <div className="flex flex-wrap items-center justify-between gap-2 px-3 pb-3">
        <div className="flex flex-wrap items-center gap-2">
          <Select
            value={modelId}
            onValueChange={(val) => {
              if (val) onModelChange(val);
            }}
          >
            <SelectTrigger className="h-8 w-auto gap-1.5 rounded-full border-border/70 bg-muted/40 px-3 text-xs font-medium">
              <SelectValue />
            </SelectTrigger>
            <SelectContent align="start">
              {MODEL_CATALOG.map((model) => {
                const ready = isProviderReady(model.provider);
                return (
                  <SelectItem key={model.id} value={model.id} className="text-xs">
                    <div className="flex items-center gap-2">
                      <span>{model.label}</span>
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${
                          ready ? 'bg-emerald-500' : 'bg-muted-foreground/30'
                        }`}
                      />
                    </div>
                  </SelectItem>
                );
              })}
            </SelectContent>
          </Select>

          {activeModel.supportsReasoning && (
            <Select
              value={reasoningEffort}
              onValueChange={(val) => {
                if (val) onReasoningChange(val as ReasoningEffort);
              }}
            >
              <SelectTrigger className="h-8 w-auto gap-1.5 rounded-full border-border/70 bg-muted/40 px-2.5 text-xs">
                <Brain className="h-3.5 w-3.5 text-muted-foreground" />
                <SelectValue />
              </SelectTrigger>
              <SelectContent align="start">
                <SelectItem value={REASONING_EFFORTS.OFF} className="text-xs">
                  Reasoning: Off
                </SelectItem>
                <SelectItem value={REASONING_EFFORTS.LOW} className="text-xs">
                  Reasoning: Low
                </SelectItem>
                <SelectItem value={REASONING_EFFORTS.MEDIUM} className="text-xs">
                  Reasoning: Medium
                </SelectItem>
                <SelectItem value={REASONING_EFFORTS.HIGH} className="text-xs">
                  Reasoning: High
                </SelectItem>
              </SelectContent>
            </Select>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  type="button"
                  variant={isRecording ? 'destructive' : 'ghost'}
                  size="icon"
                  disabled={isTranscribing || isStreaming}
                  onClick={onToggleVoice}
                  className="h-8 w-8 rounded-full"
                  aria-label="Voice input"
                />
              }
            >
              {isTranscribing ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : isRecording ? (
                <MicOff className="h-4 w-4 animate-pulse" />
              ) : (
                <Mic className="h-4 w-4" />
              )}
            </TooltipTrigger>
            <TooltipContent>
              {isRecording
                ? 'Stop recording & transcribe'
                : hasDeepgramKey
                  ? 'Voice input (Deepgram nova-3)'
                  : 'Voice input (Browser Speech — add Deepgram key in Vault for nova-3)'}
            </TooltipContent>
          </Tooltip>

          {isStreaming ? (
            <Button
              type="button"
              size="icon"
              variant="secondary"
              onClick={onStop}
              className="h-8 w-8 rounded-full"
              aria-label="Stop generating"
            >
              <Square className="h-3.5 w-3.5 fill-current" />
            </Button>
          ) : (
            <Button
              type="submit"
              size="icon"
              disabled={value.trim().length === 0}
              className="h-8 w-8 rounded-full"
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
