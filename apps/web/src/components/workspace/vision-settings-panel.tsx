'use client';

import {
  VISION_MODES,
  type VisionMode,
} from '@groundly/shared';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { cn } from '@/lib/utils';

interface VisionSettingsPanelProps {
  mode: VisionMode;
  onChange: (mode: VisionMode) => void;
}

const VISION_MODE_OPTIONS: ReadonlyArray<{
  value: VisionMode;
  label: string;
  badge?: string;
  description: string;
}> = [
  {
    value: VISION_MODES.AUTO,
    label: 'Auto',
    badge: 'Recommended',
    description:
      'Sends images directly to your selected model if it supports vision (Nemotron 3.5 Super VL, Gemini, Claude, GPT). Automatically delegates to the Vision Sub-Agent when on a text-only model.',
  },
  {
    value: VISION_MODES.SUBAGENT,
    label: 'Always Vision Sub-Agent',
    description:
      'Always extracts structured text, tables, and visual details via the Vision Sub-Agent (Nemotron 3.5 Super VL with Gemini 3.5 Flash Lite fallback) before passing evidence to your chat model.',
  },
  {
    value: VISION_MODES.DIRECT,
    label: 'Selected model only (Direct)',
    description:
      'Never delegates images to a sub-agent. If your selected model is text-only, Groundly will block image attachments and ask you to switch models.',
  },
];

export function VisionSettingsPanel({
  mode,
  onChange,
}: VisionSettingsPanelProps) {
  return (
    <div className="space-y-3">
      <RadioGroup
        value={mode}
        onValueChange={(next) => {
          if (
            next === VISION_MODES.AUTO ||
            next === VISION_MODES.SUBAGENT ||
            next === VISION_MODES.DIRECT
          ) {
            onChange(next);
          }
        }}
        className="gap-2.5"
      >
        {VISION_MODE_OPTIONS.map((option) => {
          const isSelected = mode === option.value;
          return (
            <label
              key={option.value}
              className={cn(
                'flex cursor-pointer items-start gap-3 rounded-lg border px-3.5 py-3 transition-colors',
                isSelected
                  ? 'border-foreground/30 bg-muted/40'
                  : 'border-border/70 hover:bg-muted/20'
              )}
            >
              <RadioGroupItem
                value={option.value}
                className="mt-0.5 shrink-0"
              />
              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium text-foreground">
                    {option.label}
                  </span>
                  {option.badge && (
                    <span className="rounded-full bg-muted px-2 py-0.5 font-mono text-[10px] text-muted-foreground">
                      {option.badge}
                    </span>
                  )}
                </div>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  {option.description}
                </p>
              </div>
            </label>
          );
        })}
      </RadioGroup>
    </div>
  );
}
