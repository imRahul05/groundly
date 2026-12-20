'use client';

import { useState } from 'react';
import { Popover } from '@base-ui/react/popover';
import {
  Brain,
  Check,
  ChevronDown,
  KeyRound,
  List,
  Loader2,
  Lock,
  Search,
  Sparkles,
} from 'lucide-react';
import {
  EXTRA_LLM_PROVIDERS,
  MODEL_MODALITIES,
  MODEL_PRICING_CATEGORIES,
  MODEL_TIERS,
  PROVIDER_CATEGORIES,
  PROVIDER_GROUPS,
  PROVIDER_PRESETS,
  REASONING_EFFORTS,
  REASONING_EFFORT_OPTIONS,
  getModelById,
  getProviderModelOption,
  getReasoningEffortMeta,
  isExtraProvider,
  isFreeTierModel,
  parseProviderModelId,
  toProviderModelId,
  type ExtraLlmProvider,
  type KeyProvider,
  type ModelId,
  type ModelOption,
  type ModelTier,
  type ProviderGroup,
  type ReasoningEffort,
} from '@groundly/shared';
import { useProviderModels } from '@/hooks/use-keys';
import { hasSessionKey } from '@/lib/session-keys';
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
  const [query, setQuery] = useState('');
  const activeModel = getModelById(modelId);
  const isActiveProviderReady = isProviderReady(activeModel.provider);
  const search = query.trim().toLowerCase();

  function handleOpenChange(nextOpen: boolean) {
    setIsOpen(nextOpen);
    if (!nextOpen) {
      setExpandedProvider(null);
      setQuery('');
    }
  }

  function handleToggleProvider(provider: KeyProvider) {
    setExpandedProvider((prev) => (prev === provider ? null : provider));
  }

  function handleSelectModel(nextId: ModelId) {
    onModelChange(nextId);
    setIsOpen(false);
    setExpandedProvider(null);
    setQuery('');
  }

  function handleAddKeyClick() {
    setIsOpen(false);
    setExpandedProvider(null);
    setQuery('');
    onOpenVault();
  }

  // The self-hosted server only shows when the operator has set one up.
  const visibleGroups = PROVIDER_GROUPS.filter(
    (group) =>
      group.category !== PROVIDER_CATEGORIES.SELF_HOSTED ||
      isProviderReady(group.provider)
  );
  const sections = MODEL_SECTIONS.map((section) => ({
    ...section,
    groups: visibleGroups.filter((group) =>
      section.categories.includes(group.category)
    ),
  })).filter((section) => section.groups.length > 0);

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
              ? 'hidden bg-foreground/60 sm:block'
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
          <Popover.Popup className="font-jb w-[360px] max-w-[calc(100vw-2rem)] rounded-xl border border-border/90 bg-popover p-1.5 text-popover-foreground shadow-lg ring-1 ring-foreground/5 outline-none data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95">
            <div className="flex items-center justify-between px-2.5 pt-1 pb-1.5">
              <span className="font-jb text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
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

            <label className="mx-0.5 mb-1.5 flex items-center gap-1.5 rounded-lg border border-border/70 bg-background/70 px-2 focus-within:ring-2 focus-within:ring-ring/50">
              <Search aria-hidden="true" className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search models, e.g. nemotron, kimi, qwen"
                aria-label="Search models"
                className="h-8 min-w-0 flex-1 bg-transparent text-xs outline-none placeholder:text-muted-foreground"
              />
            </label>

            <div className="max-h-[60vh] space-y-1.5 overflow-y-auto px-0.5 pb-0.5">
              {sections.map((section) => (
                <section key={section.id} className="space-y-1.5">
                  <h3 className="px-2 pt-1 font-jb text-[9.5px] font-medium uppercase tracking-wider text-muted-foreground">
                    {section.label}
                  </h3>
                  {section.groups.map((group) => {
                    const isReady = isProviderReady(group.provider);
                    const matchesGroup =
                      search.length > 0 &&
                      `${group.label} ${group.tagline}`.toLowerCase().includes(search);
                    const shownModels =
                      search.length === 0 || matchesGroup
                        ? group.models
                        : group.models.filter((m) => modelMatches(m, search));
                    const hasLiveList =
                      isExtraProvider(group.provider) && isReady;
                    if (
                      search.length > 0 &&
                      !matchesGroup &&
                      shownModels.length === 0 &&
                      !hasLiveList
                    ) {
                      return null;
                    }
                    const isExpanded =
                      expandedProvider === group.provider ||
                      (search.length > 0 && shownModels.length > 0);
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
                                {group.models.length > 0 && (
                                  <span className="rounded-full bg-muted px-1.5 py-px font-jb text-[9.5px] text-muted-foreground">
                                    {group.models.length}
                                  </span>
                                )}
                              </div>
                              <p className="truncate font-jb text-[10px] text-muted-foreground">
                                {isActiveGroup && !isExpanded
                                  ? `Active: ${activeModel.shortLabel}`
                                  : group.tagline}
                              </p>
                            </div>
                          </button>

                          <div className="flex shrink-0 items-center gap-2">
                            {isReady ? (
                              <span className="inline-flex items-center gap-1 font-jb text-[10px] text-muted-foreground">
                                <span className="h-1.5 w-1.5 rounded-full bg-foreground/60" />
                                Ready
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={handleAddKeyClick}
                                className="font-jb text-[10px] text-amber-700 underline-offset-2 hover:underline dark:text-amber-400"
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
                            {shownModels.map((model) => (
                              <ModelRow
                                key={model.id}
                                model={model}
                                isSelected={model.id === activeModel.id}
                                isLocked={isModelLocked(model.id)}
                                onSelect={() => handleSelectModel(model.id)}
                                onLocked={handleAddKeyClick}
                              />
                            ))}
                            {isExtraProvider(group.provider) && (
                              <ProviderModelBrowser
                                provider={group.provider}
                                isReady={isReady}
                                search={search}
                                featuredIds={group.models.map((m) => m.id)}
                                activeModelId={activeModel.id}
                                isModelLocked={isModelLocked}
                                onSelect={handleSelectModel}
                                onAddKey={handleAddKeyClick}
                              />
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </section>
              ))}
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

interface ModelSection {
  id: string;
  label: string;
  categories: readonly ProviderGroup['category'][];
}

const MODEL_SECTIONS: readonly ModelSection[] = [
  { id: 'built-in', label: 'Built in', categories: ['built-in'] },
  {
    id: 'open',
    label: 'Open and other models',
    categories: [PROVIDER_CATEGORIES.DIRECT],
  },
  {
    id: 'gateways',
    label: 'One key, many models',
    categories: [PROVIDER_CATEGORIES.GATEWAY, PROVIDER_CATEGORIES.SELF_HOSTED],
  },
];

function modelMatches(model: ModelOption, search: string): boolean {
  return `${model.label} ${model.id} ${model.description}`
    .toLowerCase()
    .includes(search);
}

interface ModelRowProps {
  model: ModelOption;
  isSelected: boolean;
  isLocked: boolean;
  isFree?: boolean;
  onSelect: () => void;
  onLocked: () => void;
}

function ModelRow({
  model,
  isSelected,
  isLocked,
  isFree = false,
  onSelect,
  onLocked,
}: ModelRowProps) {
  return (
    <button
      type="button"
      onClick={() => (isLocked ? onLocked() : onSelect())}
      className={`flex w-full items-start justify-between gap-2 rounded-md px-2 py-1.5 text-left transition-colors ${
        isSelected ? 'bg-accent text-accent-foreground' : 'hover:bg-muted/70'
      }`}
    >
      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="flex flex-wrap items-center gap-1">
          <span className="truncate text-xs font-medium">{model.label}</span>
          <span
            className={`rounded px-1 py-px font-jb text-[9px] uppercase ${getTierBadgeClasses(model.tier)}`}
          >
            {model.tier}
          </span>
          {model.pricingCategory ===
          MODEL_PRICING_CATEGORIES.NVIDIA_FREE_ENDPOINT ? (
            <span className="rounded bg-emerald-500/12 px-1 py-px font-jb text-[9px] uppercase text-emerald-700 dark:text-emerald-400">
              Free Endpoint
            </span>
          ) : model.pricingCategory ===
            MODEL_PRICING_CATEGORIES.NVIDIA_PAID_ENDPOINT ? (
            <span className="rounded bg-amber-500/12 px-1 py-px font-jb text-[9px] uppercase text-amber-700 dark:text-amber-400">
              Paid
            </span>
          ) : (
            (isFree ||
              (isExtraProvider(model.provider) && isFreeTierModel(model.id))) && (
              <span className="rounded bg-emerald-500/12 px-1 py-px font-jb text-[9px] uppercase text-emerald-700 dark:text-emerald-400">
                Free
              </span>
            )
          )}
          {model.inputModalities?.includes(MODEL_MODALITIES.IMAGE) && (
            <span className="rounded bg-muted px-1 py-px font-jb text-[9px] uppercase text-muted-foreground">
              Vision
            </span>
          )}
          {model.isReasoningCapable && (
            <span className="rounded bg-muted px-1 py-px font-jb text-[9px] uppercase text-muted-foreground">
              Reasoning
            </span>
          )}
        </div>
        <p className="truncate text-[11px] text-muted-foreground">
          {isLocked ? 'Needs your own API key (BYOK)' : model.description}
        </p>
      </div>

      <div className="flex shrink-0 items-center gap-1.5 pt-0.5">
        <span className="font-jb text-[10px] text-muted-foreground">
          {formatContextWindow(model.contextWindow)}
        </span>
        <span className="flex h-4 w-4 items-center justify-center">
          {isSelected && <Check className="h-3.5 w-3.5 text-foreground" />}
          {isLocked && <Lock className="h-3 w-3 text-muted-foreground" />}
        </span>
      </div>
    </button>
  );
}

/** Rows shown from a live list before the person narrows it by searching. */
const MAX_LIVE_ROWS = 40;

interface ProviderModelBrowserProps {
  provider: ExtraLlmProvider;
  isReady: boolean;
  search: string;
  featuredIds: readonly string[];
  activeModelId: string;
  isModelLocked: (modelId: ModelId) => boolean;
  onSelect: (modelId: ModelId) => void;
  onAddKey: () => void;
}

/**
 * Every model the provider serves, read live from its `/models` list, plus a
 * field to use any model id. Loads only once the group is open.
 */
function ProviderModelBrowser({
  provider,
  isReady,
  search,
  featuredIds,
  activeModelId,
  isModelLocked,
  onSelect,
  onAddKey,
}: ProviderModelBrowserProps) {
  const [showAll, setShowAll] = useState(false);
  const [customModel, setCustomModel] = useState('');
  const list = useProviderModels(provider, isReady, hasSessionKey(provider));
  const preset = PROVIDER_PRESETS[provider];

  if (!isReady) {
    return (
      <div className="flex items-center justify-between gap-2 px-2 py-1.5 text-[11px] text-muted-foreground">
        <span>Add a {preset.label} key to see all its models.</span>
        <button
          type="button"
          onClick={onAddKey}
          className="shrink-0 font-jb text-[10px] text-amber-700 underline-offset-2 hover:underline dark:text-amber-400"
        >
          Add key
        </button>
      </div>
    );
  }

  const live = (list.data?.models ?? []).filter(
    (item) =>
      !featuredIds.includes(item.id) &&
      (search.length === 0 ||
        `${item.model} ${item.name ?? ''}`.toLowerCase().includes(search))
  );
  const visible = showAll || search.length > 0 ? live : live.slice(0, 0);
  const capped = visible.slice(0, MAX_LIVE_ROWS);
  const customId = toProviderModelId(provider, customModel.trim());
  const isCustomValid =
    customModel.trim().length > 0 && parseProviderModelId(customId) !== null;

  return (
    <div className="space-y-1 pt-0.5">
      {list.isPending ? (
        <p className="flex items-center gap-1.5 px-2 py-1.5 text-[11px] text-muted-foreground">
          <Loader2 aria-hidden="true" className="h-3 w-3 animate-spin motion-reduce:animate-none" />
          Loading {preset.label} models
        </p>
      ) : list.data?.error ? (
        <p className="px-2 py-1 text-[11px] text-muted-foreground">
          {list.data.error} You can still enter a model id below.
        </p>
      ) : (
        <>
          {capped.map((item) => {
            const option = getProviderModelOption(
              item.id,
              item.contextWindow ?? undefined
            );
            if (!option) return null;
            const named = item.name ? { ...option, label: item.name } : option;
            return (
              <ModelRow
                key={item.id}
                model={named}
                isFree={item.isFree}
                isSelected={item.id === activeModelId}
                isLocked={isModelLocked(option.id)}
                onSelect={() => onSelect(option.id)}
                onLocked={onAddKey}
              />
            );
          })}
          {live.length > 0 && search.length === 0 && (
            <button
              type="button"
              onClick={() => setShowAll((value) => !value)}
              className="flex w-full items-center gap-1.5 rounded-md px-2 py-1.5 text-left text-[11px] text-muted-foreground transition-colors hover:bg-muted/70 hover:text-foreground"
            >
              <List aria-hidden="true" className="h-3 w-3" />
              {showAll
                ? 'Hide the full list'
                : `Browse all ${live.length.toLocaleString()} models`}
            </button>
          )}
          {visible.length > MAX_LIVE_ROWS && (
            <p className="px-2 py-1 text-[10.5px] text-muted-foreground">
              Showing {MAX_LIVE_ROWS} of {visible.length.toLocaleString()}. Type to narrow the list.
            </p>
          )}
        </>
      )}
      {provider === EXTRA_LLM_PROVIDERS.NVIDIA && (
        <p className="px-2 pt-0.5 text-[10.5px] leading-snug text-muted-foreground">
          BYOK · NVIDIA Free Endpoints follow NVIDIA Trial Terms &amp; rate limits. Document excerpts are sent to NVIDIA when selected.
        </p>
      )}
      <form
        className="flex items-center gap-1.5 px-1 pt-0.5 pb-0.5"
        onSubmit={(event) => {
          event.preventDefault();
          if (isCustomValid) onSelect(customId);
        }}
      >
        <input
          value={customModel}
          onChange={(event) => setCustomModel(event.target.value)}
          placeholder="Or type any model id"
          aria-label={`${preset.label} model id`}
          spellCheck={false}
          className="h-7 min-w-0 flex-1 rounded-md border border-border/70 bg-background px-2 font-jb text-[11px] outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        />
        <button
          type="submit"
          disabled={!isCustomValid}
          className="h-7 shrink-0 rounded-md border border-border/80 px-2 text-[11px] font-medium transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-45"
        >
          Use
        </button>
      </form>
    </div>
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
          <Popover.Popup className="font-jb w-64 rounded-xl border border-border/90 bg-popover p-1.5 text-popover-foreground shadow-lg ring-1 ring-foreground/5 outline-none data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95">
            <div className="flex items-center justify-between px-2 pt-1 pb-1.5">
              <span className="inline-flex items-center gap-1 font-jb text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                <Sparkles className="h-3 w-3" />
                Reasoning
              </span>
              <span className="truncate font-jb text-[10px] text-muted-foreground">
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
                          <span className="font-jb text-[9px] text-muted-foreground">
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
    return 'bg-foreground/5 text-muted-foreground';
  }
  return 'bg-muted text-muted-foreground';
}

function formatContextWindow(tokens: number): string {
  if (tokens >= 1_000_000) {
    return `${Math.round(tokens / 1_000_000)}M`;
  }
  return `${Math.round(tokens / 1_000)}K`;
}
