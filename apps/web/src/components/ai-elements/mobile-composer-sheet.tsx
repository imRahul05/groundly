'use client';

import { useState } from 'react';
import {
  Brain,
  ChevronLeft,
  ChevronRight,
  FileUp,
  Globe,
  ImagePlus,
  Link2,
} from 'lucide-react';
import {
  REASONING_EFFORT_OPTIONS,
  getModelById,
  type KeyProvider,
  type ModelId,
  type ReasoningEffort,
} from '@groundly/shared';
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet';
import { cn } from '@/lib/utils';
import { ModelPickerPanel } from './model-selector';
import { ProviderLogo } from './provider-logo';

interface MobileComposerSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  modelId: ModelId;
  onModelChange: (modelId: ModelId) => void;
  reasoningEffort: ReasoningEffort;
  onReasoningChange: (effort: ReasoningEffort) => void;
  isProviderReady: (provider: KeyProvider) => boolean;
  isModelLocked: (modelId: ModelId) => boolean;
  onOpenVault: () => void;
  isWebSearchEnabled: boolean;
  onToggleWebSearch?: () => void;
  canAttachImage: boolean;
  hasImageAction: boolean;
  hasDocumentAction: boolean;
  hasLinkAction: boolean;
  onPickImage: () => void;
  onPickDocument: () => void;
  onOpenLinkInput: () => void;
  isDisabled: boolean;
}

type SheetView = 'root' | 'models';

export function MobileComposerSheet({
  open,
  onOpenChange,
  modelId,
  onModelChange,
  reasoningEffort,
  onReasoningChange,
  isProviderReady,
  isModelLocked,
  onOpenVault,
  isWebSearchEnabled,
  onToggleWebSearch,
  canAttachImage,
  hasImageAction,
  hasDocumentAction,
  hasLinkAction,
  onPickImage,
  onPickDocument,
  onOpenLinkInput,
  isDisabled,
}: MobileComposerSheetProps) {
  const [view, setView] = useState<SheetView>('root');
  const activeModel = getModelById(modelId);
  const supportedReasoning = REASONING_EFFORT_OPTIONS.filter((opt) =>
    activeModel.supportedReasoningLevels.includes(opt.value)
  );
  const hasAttachments = hasImageAction || hasDocumentAction || hasLinkAction;

  function handleOpenChange(nextOpen: boolean) {
    onOpenChange(nextOpen);
    if (!nextOpen) {
      setView('root');
    }
  }

  function handleSelectModel(nextId: ModelId) {
    onModelChange(nextId);
    setView('root');
    onOpenChange(false);
  }

  function handleOpenVault() {
    setView('root');
    onOpenChange(false);
    onOpenVault();
  }

  return (
    <Sheet open={open} onOpenChange={handleOpenChange}>
      <SheetContent
        side="bottom"
        showCloseButton={false}
        className="max-h-[82dvh] gap-3 rounded-t-3xl border-border/80 bg-popover px-3.5 pt-2.5 pb-[max(1.25rem,env(safe-area-inset-bottom))] sm:hidden"
      >
        <SheetTitle className="sr-only">
          {view === 'models' ? 'Select AI Model' : 'Prompt tools and settings'}
        </SheetTitle>

        <div
          aria-hidden="true"
          className="mx-auto h-1 w-9 shrink-0 rounded-full bg-border"
        />

        {view === 'models' ? (
          <div className="flex min-h-0 flex-col gap-2">
            <div className="flex items-center gap-1 px-1">
              <button
                type="button"
                onClick={() => setView('root')}
                className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <ChevronLeft className="size-4" />
                <span>Back</span>
              </button>
            </div>
            <ModelPickerPanel
              modelId={modelId}
              onModelChange={handleSelectModel}
              isProviderReady={isProviderReady}
              isModelLocked={isModelLocked}
              onOpenVault={handleOpenVault}
              listMaxHeightClass="max-h-[58dvh]"
            />
          </div>
        ) : (
          <div className="space-y-3 overflow-y-auto">
            {hasAttachments && (
              <div className="grid grid-cols-3 gap-2">
                {hasImageAction && (
                  <button
                    type="button"
                    disabled={isDisabled || !canAttachImage}
                    onClick={() => {
                      handleOpenChange(false);
                      onPickImage();
                    }}
                    className="flex flex-col items-center justify-center gap-1.5 rounded-2xl border border-border/80 bg-muted/50 px-2 py-3 text-xs font-medium text-foreground transition-colors hover:bg-muted disabled:opacity-45"
                  >
                    <ImagePlus className="size-4.5 text-foreground/85" />
                    <span>Image</span>
                  </button>
                )}
                {hasDocumentAction && (
                  <button
                    type="button"
                    disabled={isDisabled}
                    onClick={() => {
                      handleOpenChange(false);
                      onPickDocument();
                    }}
                    className="flex flex-col items-center justify-center gap-1.5 rounded-2xl border border-border/80 bg-muted/50 px-2 py-3 text-xs font-medium text-foreground transition-colors hover:bg-muted disabled:opacity-45"
                  >
                    <FileUp className="size-4.5 text-foreground/85" />
                    <span>Document</span>
                  </button>
                )}
                {hasLinkAction && (
                  <button
                    type="button"
                    disabled={isDisabled}
                    onClick={() => {
                      handleOpenChange(false);
                      onOpenLinkInput();
                    }}
                    className="flex flex-col items-center justify-center gap-1.5 rounded-2xl border border-border/80 bg-muted/50 px-2 py-3 text-xs font-medium text-foreground transition-colors hover:bg-muted disabled:opacity-45"
                  >
                    <Link2 className="size-4.5 text-foreground/85" />
                    <span>Link</span>
                  </button>
                )}
              </div>
            )}

            <div className="overflow-hidden rounded-2xl border border-border/80 bg-muted/40 divide-y divide-border/70">
              {onToggleWebSearch && (
                <button
                  type="button"
                  role="switch"
                  aria-checked={isWebSearchEnabled}
                  disabled={isDisabled}
                  onClick={onToggleWebSearch}
                  className="flex w-full items-center justify-between gap-3 px-3 py-3 text-left transition-colors hover:bg-muted/70 disabled:opacity-50"
                >
                  <div className="flex min-w-0 items-center gap-2.5">
                    <span
                      className={cn(
                        'flex size-8 shrink-0 items-center justify-center rounded-xl border',
                        isWebSearchEnabled
                          ? 'border-blue-500/40 bg-blue-500/12 text-blue-600 dark:text-blue-400'
                          : 'border-border/80 bg-background text-muted-foreground'
                      )}
                    >
                      <Globe className="size-4" />
                    </span>
                    <div className="min-w-0">
                      <p className="text-[13px] font-medium text-foreground">
                        Web &amp; Docs Search
                      </p>
                      <p className="truncate text-[11px] text-muted-foreground">
                        {isWebSearchEnabled
                          ? 'Live web & Context7 docs enabled'
                          : 'Search your documents only'}
                      </p>
                    </div>
                  </div>
                  <span
                    aria-hidden="true"
                    className={cn(
                      'relative inline-flex h-6 w-10 shrink-0 rounded-full border transition-colors',
                      isWebSearchEnabled
                        ? 'border-blue-500 bg-blue-500'
                        : 'border-border bg-muted-foreground/25'
                    )}
                  >
                    <span
                      className={cn(
                        'mt-0.5 ml-0.5 size-4.5 rounded-full bg-white shadow-xs transition-transform',
                        isWebSearchEnabled ? 'translate-x-4' : 'translate-x-0'
                      )}
                    />
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setView('models')}
                className="flex w-full items-center justify-between gap-3 px-3 py-3 text-left transition-colors hover:bg-muted/70"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-xl border border-border/80 bg-background">
                    <ProviderLogo
                      provider={activeModel.provider}
                      className="size-4"
                    />
                  </span>
                  <div className="min-w-0">
                    <p className="text-[13px] font-medium text-foreground">
                      Model
                    </p>
                    <p className="truncate text-[11px] text-muted-foreground">
                      {activeModel.label}
                    </p>
                  </div>
                </div>
                <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
              </button>

              {activeModel.supportsReasoning &&
                supportedReasoning.length > 1 && (
                  <div className="flex items-center justify-between gap-2 px-3 py-3">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <span className="flex size-8 shrink-0 items-center justify-center rounded-xl border border-border/80 bg-background text-foreground">
                        <Brain className="size-4" />
                      </span>
                      <div className="min-w-0">
                        <p className="text-[13px] font-medium text-foreground">
                          Reasoning
                        </p>
                        <p className="text-[11px] text-muted-foreground">
                          Thinking depth
                        </p>
                      </div>
                    </div>
                    <div
                      role="group"
                      aria-label="Reasoning effort"
                      className="inline-flex shrink-0 items-center gap-0.5 rounded-lg border border-border/80 bg-background p-0.5"
                    >
                      {supportedReasoning.map((option) => {
                        const isSelected = option.value === reasoningEffort;
                        return (
                          <button
                            key={option.value}
                            type="button"
                            onClick={() => onReasoningChange(option.value)}
                            className={cn(
                              'rounded-md px-2 py-1 text-[11px] font-medium transition-colors',
                              isSelected
                                ? 'bg-foreground text-background'
                                : 'text-muted-foreground hover:text-foreground'
                            )}
                          >
                            {option.shortLabel}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
            </div>
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
