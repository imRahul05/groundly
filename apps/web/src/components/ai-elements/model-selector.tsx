'use client';

import { useState } from 'react';
import { Popover } from '@base-ui/react/popover';
import {
  Brain,
  Check,
  ChevronDown,
  KeyRound,
  Lock,
  Sparkles,
} from 'lucide-react';
import {
  MODEL_TIERS,
  PROVIDER_GROUPS,
  REASONING_EFFORTS,
  REASONING_EFFORT_OPTIONS,
  getModelById,
  getReasoningEffortMeta,
  type KeyProvider,
  type ModelId,
  type ModelOption,
  type ModelTier,
  type ReasoningEffort,
} from '@groundly/shared';
import { ProviderLogo } from './provider-logo';

/**
 * Name for narrow screens, where the logo beside it already says who makes
 * the model: "Gemini 4 Hydrogen" becomes "Hydrogen".
 */
function getCompactModelName(shortLabel: string): string {
  return shortLabel.replace(/^(?:Gemini [\d.]+|Claude|GPT-[\d.]+) /, '');
}

interface ModelSelectorProps {
  modelId: ModelId;
  onModelChange: (modelId: ModelId) => void;
  isProviderReady: (provider: KeyProvider) => boolean;
  /** The model works only with the person's own key, and there is none. */
  isModelLocked: (modelId: ModelId) => boolean;
  onOpenVault: () => void;
}

interface ReasoningSelectorProps {
  model: ModelOption;
  reasoningEffort: ReasoningEffort;
  onReasoningChange: (effort: ReasoningEffort) => void;
}

export function ModelSelector({
  modelId,
  onModelChange,
  isProviderReady,
  isModelLocked,
  onOpenVault,
}: ModelSelectorProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [expandedProvider, setExpandedProvider] = useState<KeyProvider | null>(
    null
  );
  const activeModel = getModelById(modelId);
  const isActiveProviderReady = isProviderReady(activeModel.provider);

  function handleOpenChange(nextOpen: boolean) {
    setIsOpen(nextOpen);
    if (!nextOpen) {
      setExpandedProvider(null);
    }
  }

  function handleToggleProvider(provider: KeyProvider) {
    setExpandedProvider((prev) => (prev === provider ? null : provider));
  }

  function handleSelectModel(nextId: ModelId) {
    onModelChange(nextId);
    setIsOpen(false);
    setExpandedProvider(null);
  }

  function handleAddKeyClick() {
    setIsOpen(false);
    setExpandedProvider(null);
    onOpenVault();
  }

  return (
    <Popover.Root open={isOpen} onOpenChange={handleOpenChange}>
      <Popover.Trigger
        type="button"
        className="inline-flex h-11 min-w-0 items-center gap-1.5 rounded-full border border-transparent px-2 text-xs font-medium sm:h-8 sm:gap-2 sm:border-border/80 sm:bg-muted/45 sm:px-3 text-foreground transition-colors hover:border-foreground/30 hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        aria-label={`Select AI model, ${activeModel.label} selected`}
      >
        <ProviderLogo
          provider={activeModel.provider}
          className="h-3.5 w-3.5 shrink-0"
        />
        <span className="truncate sm:hidden">
          {getCompactModelName(activeModel.shortLabel)}
        </span>
        <span className="hidden max-w-36 truncate sm:inline">
          {activeModel.shortLabel}
        </span>
        <span
          className={`h-1.5 w-1.5 shrink-0 rounded-full ${
            isActiveProviderReady
              ? 'hidden bg-emerald-500 sm:block'
              : 'bg-amber-500/70'
          }`}
          title={
            isActiveProviderReady
              ? 'API key ready'
              : 'API key required in Vault'
          }
        />
        <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
      </Popover.Trigger>

      <Popover.Portal>
        <Popover.Positioner
          side="top"
          align="start"
          sideOffset={8}
          className="z-50"
        >
          <Popover.Popup className="w-[336px] max-w-[calc(100vw-2rem)] rounded-xl border border-border/90 bg-popover p-1.5 text-popover-foreground shadow-lg ring-1 ring-foreground/5 outline-none data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95">
            <div className="flex items-center justify-between px-2.5 pt-1 pb-1.5">
              <span className="font-mono text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                Select Provider & Model
              </span>
              <button
                type="button"
                onClick={handleAddKeyClick}
                className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <KeyRound className="h-3 w-3" />
                <span>API Keys</span>
              </button>
            </div>

            <div className="max-h-[60vh] space-y-1.5 overflow-y-auto px-0.5 pb-0.5">
              {PROVIDER_GROUPS.map((group) => {
                const isReady = isProviderReady(group.provider);
                const isExpanded = expandedProvider === group.provider;
                const isActiveGroup = activeModel.provider === group.provider;

                return (
                  <div
                    key={group.provider}
                    className={`rounded-lg border transition-colors ${
                      isExpanded || isActiveGroup
                        ? 'border-border/90 bg-background/80'
                        : 'border-border/60 bg-background/50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 px-2 py-2">
                      <button
                        type="button"
                        onClick={() => handleToggleProvider(group.provider)}
                        aria-expanded={isExpanded}
                        className="flex min-w-0 flex-1 items-center gap-2 text-left"
                      >
                        <ProviderLogo
                          provider={group.provider}
                          className="h-3.5 w-3.5 shrink-0"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="truncate text-xs font-semibold text-foreground">
                              {group.label}
                            </span>
                            <span className="rounded-full bg-muted px-1.5 py-px font-mono text-[9.5px] text-muted-foreground">
                              {group.models.length}
                            </span>
                          </div>
                          {isActiveGroup && !isExpanded && (
                            <p className="truncate font-mono text-[10px] text-muted-foreground">
                              Active: {activeModel.shortLabel}
                            </p>
                          )}
                        </div>
                      </button>

                      <div className="flex shrink-0 items-center gap-2">
                        {isReady ? (
                          <span className="inline-flex items-center gap-1 font-mono text-[10px] text-emerald-700 dark:text-emerald-400">
                            <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                            Ready
                          </span>
                        ) : (
                          <button
                            type="button"
                            onClick={handleAddKeyClick}
                            className="font-mono text-[10px] text-amber-700 underline-offset-2 hover:underline dark:text-amber-400"
                          >
                            Add key
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => handleToggleProvider(group.provider)}
                          aria-label={`${isExpanded ? 'Collapse' : 'Expand'} ${group.label} models`}
                          className="rounded p-0.5 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                        >
                          <ChevronDown
                            className={`h-3.5 w-3.5 transition-transform duration-200 ${
                              isExpanded ? 'rotate-180' : 'rotate-0'
                            }`}
                          />
                        </button>
                      </div>
                    </div>

                    {isExpanded && (
                      <div className="space-y-0.5 border-t border-border/60 p-1">
                        {group.models.map((model) => {
                          const isSelected = model.id === activeModel.id;
                          const isLocked = isModelLocked(model.id);
                          return (
                            <button
                              key={model.id}
                              type="button"
                              onClick={() =>
                                isLocked
                                  ? handleAddKeyClick()
                                  : handleSelectModel(model.id)
                              }
                              className={`flex w-full items-start justify-between gap-2 rounded-md px-2 py-1.5 text-left transition-colors ${
                                isSelected
                                  ? 'bg-accent text-accent-foreground'
                                  : 'hover:bg-muted/70'
                              }`}
                            >
                              <div className="min-w-0 flex-1 space-y-0.5">
                                <div className="flex items-center gap-1.5">
                                  <span className="truncate text-xs font-medium">
                                    {model.label}
                                  </span>
                                  <span
                                    className={`rounded px-1 py-px font-mono text-[9px] uppercase ${getTierBadgeClasses(model.tier)}`}
                                  >
                                    {model.tier}
                                  </span>
                                </div>
                                <p className="truncate text-[11px] text-muted-foreground">
                                  {isLocked
                                    ? 'Needs your own API key'
                                    : model.description}
                                </p>
                              </div>

                              <div className="flex shrink-0 items-center gap-1.5 pt-0.5">
                                <span className="font-mono text-[10px] text-muted-foreground">
                                  {formatContextWindow(model.contextWindow)}
                                </span>
                                <span className="flex h-4 w-4 items-center justify-center">
                                  {isSelected && (
                                    <Check className="h-3.5 w-3.5 text-foreground" />
                                  )}
                                  {isLocked && (
                                    <Lock className="h-3 w-3 text-muted-foreground" />
                                  )}
                                </span>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

export function ReasoningSelector({
  model,
  reasoningEffort,
  onReasoningChange,
}: ReasoningSelectorProps) {
  const [isOpen, setIsOpen] = useState(false);
  const currentMeta = getReasoningEffortMeta(reasoningEffort);
  const isReasoningActive = reasoningEffort !== REASONING_EFFORTS.OFF;

  function handleSelectEffort(effort: ReasoningEffort) {
    onReasoningChange(effort);
    setIsOpen(false);
  }

  return (
    <Popover.Root open={isOpen} onOpenChange={setIsOpen}>
      <Popover.Trigger
        type="button"
        className={`inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full border px-2 text-xs transition-colors max-sm:border-transparent max-sm:bg-transparent sm:h-8 sm:px-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 ${
          isReasoningActive
            ? 'border-foreground/25 bg-foreground/[0.06] font-medium text-foreground hover:bg-foreground/[0.1]'
            : 'border-border/80 bg-muted/40 text-muted-foreground hover:bg-muted hover:text-foreground'
        }`}
        aria-label={`Select reasoning level, ${currentMeta.label} selected`}
      >
        <Brain
          className={`h-3.5 w-3.5 shrink-0 ${
            isReasoningActive ? 'text-foreground' : 'text-muted-foreground'
          }`}
        />
        <span className="max-[359px]:hidden sm:hidden">
          {currentMeta.shortLabel}
        </span>
        <span className="hidden sm:inline">{currentMeta.label}</span>
        <ChevronDown className="hidden h-3 w-3 shrink-0 text-muted-foreground sm:block" />
      </Popover.Trigger>

      <Popover.Portal>
        <Popover.Positioner
          side="top"
          align="start"
          sideOffset={8}
          className="z-50"
        >
          <Popover.Popup className="w-64 rounded-xl border border-border/90 bg-popover p-1.5 text-popover-foreground shadow-lg ring-1 ring-foreground/5 outline-none data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95">
            <div className="flex items-center justify-between px-2 pt-1 pb-1.5">
              <span className="inline-flex items-center gap-1 font-mono text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                <Sparkles className="h-3 w-3" />
                Reasoning
              </span>
              <span className="truncate font-mono text-[10px] text-muted-foreground">
                {model.shortLabel}
              </span>
            </div>

            <div className="space-y-0.5">
              {REASONING_EFFORT_OPTIONS.map((option) => {
                const isSupported = model.supportedReasoningLevels.includes(
                  option.value
                );
                const isSelected = option.value === reasoningEffort;

                return (
                  <button
                    key={option.value}
                    type="button"
                    disabled={!isSupported}
                    onClick={() => handleSelectEffort(option.value)}
                    className={`flex w-full items-start justify-between gap-2 rounded-lg px-2 py-1.5 text-left transition-colors ${
                      isSelected
                        ? 'bg-accent text-accent-foreground'
                        : isSupported
                          ? 'hover:bg-muted/70'
                          : 'cursor-not-allowed opacity-45'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-medium">
                          {option.label}
                        </span>
                        {!isSupported && (
                          <span className="font-mono text-[9px] text-muted-foreground">
                            {option.value === REASONING_EFFORTS.OFF
                              ? 'Always on'
                              : 'Unsupported'}
                          </span>
                        )}
                      </div>
                      <p className="text-[11px] leading-snug text-muted-foreground">
                        {option.description}
                      </p>
                    </div>

                    <span className="flex h-4 w-4 shrink-0 items-center justify-center pt-0.5">
                      {isSelected && <Check className="h-3.5 w-3.5" />}
                    </span>
                  </button>
                );
              })}
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

function getTierBadgeClasses(tier: ModelTier): string {
  if (tier === MODEL_TIERS.FLAGSHIP) {
    return 'bg-foreground/10 text-foreground';
  }
  if (tier === MODEL_TIERS.FAST) {
    return 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-400';
  }
  return 'bg-muted text-muted-foreground';
}

function formatContextWindow(tokens: number): string {
  if (tokens >= 1_000_000) {
    return `${Math.round(tokens / 1_000_000)}M`;
  }
  return `${Math.round(tokens / 1_000)}K`;
}
