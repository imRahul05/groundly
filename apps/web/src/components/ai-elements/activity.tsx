'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  ChevronRight,
  CircleSlash,
  Loader2,
  ShieldCheck,
  TriangleAlert,
} from 'lucide-react';
import type { CitationItem, TraceStep } from '@groundly/shared';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible';
import {
  buildActivity,
  type ActivityKind,
  type ActivityRow,
  type ActivityView,
} from '@/lib/activity';
import { formatDuration, type ReasoningStep } from '@/lib/format';
import { cn } from '@/lib/utils';
import {
  ReadProgressBar,
  Section,
  SourceChips,
  STAGE_FILL,
  STAGE_NAMES,
  ThoughtBody,
  ThoughtList,
  ActivityStat,
  ROW_ICONS,
  STAGE_TEXT,
  StepTimeline,
  TONE_CLASSES,
} from './activity-parts';
import { SubagentRuns } from './subagent';

/** Thought titles kept in view while the model is still thinking. */
const MAX_LIVE_THOUGHTS = 5;

interface ActivityProps {
  steps: TraceStep[];
  reasoning: string;
  citations: CitationItem[];
  /** The turn is still running. */
  isLive: boolean;
  /** Answer text has started, so the live card shrinks out of its way. */
  hasAnswer: boolean;
  onSelectCitation: (citation: CitationItem) => void;
}

/**
 * While a turn runs: a card with the stages (search, think, write, check),
 * the documents found and the model's thoughts as they arrive. Afterwards:
 * one line that opens into where the time went, the documents read, the
 * reasoning and the statements to double-check.
 */
export function Activity({
  steps,
  reasoning,
  citations,
  isLive,
  hasAnswer,
  onSelectCitation,
}: ActivityProps) {
  const isWorking = isLive && !hasAnswer;
  const activity = useMemo(
    () => buildActivity({ steps, reasoning, citations, isLive, hasAnswer }),
    [steps, reasoning, citations, isLive, hasAnswer]
  );

  const hasSubagents = steps.some((step) => Boolean(step.subagent));
  if (!isWorking && activity.rows.length === 0 && !hasSubagents) {
    return null;
  }
  if (isLive) {
    return (
      <>
        <LiveActivity
          activity={activity}
          isWorking={isWorking}
          onSelectCitation={onSelectCitation}
        />
        {hasSubagents && <SubagentRuns steps={steps} />}
      </>
    );
  }
  return (
    <>
      <ActivitySummary activity={activity} onSelectCitation={onSelectCitation} />
      {hasSubagents && <SubagentRuns steps={steps} />}
    </>
  );
}

/** Stages on the live track, in order. */
function getTrackStages(rows: ActivityRow[]): ActivityKind[] {
  // A reply that skipped retrieval only has the steps it actually ran.
  if (rows.some((row) => row.kind === 'route')) {
    return rows.map((row) => row.kind);
  }
  const hasThinking = rows.some((row) => row.kind === 'think');
  const isPastThinking = rows.some(
    (row) => row.kind === 'write' || row.kind === 'check'
  );
  return hasThinking || !isPastThinking
    ? ['search', 'think', 'write', 'check']
    : ['search', 'write', 'check'];
}

interface LiveActivityProps {
  activity: ActivityView;
  /** No answer text yet, so the card shows the current stage's detail. */
  isWorking: boolean;
  onSelectCitation: (citation: CitationItem) => void;
}

function LiveActivity({
  activity,
  isWorking,
  onSelectCitation,
}: LiveActivityProps) {
  const stages = getTrackStages(activity.rows);
  const activeRow = activity.rows.findLast((row) => row.isActive);
  const headline = isWorking
    ? activity.headline
    : (activeRow?.label ?? activity.stage);

  return (
    <div className="font-prose text-[13px]">
      <div
        className={cn(
          'animate-groundly-fade rounded-2xl border border-border/75 bg-card',
          isWorking ? 'px-4 py-3' : 'px-3.5 py-2.5'
        )}
      >
        <div className="flex items-center gap-2.5">
          <LiveStageIcon kind={activeRow?.kind ?? 'search'} />
          <span
            className={cn(
              'min-w-0 flex-1 truncate text-foreground/85',
              isWorking && 'shimmer font-medium'
            )}
          >
            {headline}
          </span>
          <ElapsedTime />
        </div>

        <StageTrack stages={stages} rows={activity.rows} />

        {isWorking && activeRow?.kind === 'search' && (
          <div className="mt-3 space-y-2">
            {activeRow.progress && <ReadProgressBar progress={activeRow.progress} />}
            <SourceChips
              sources={activity.sources}
              onSelectCitation={onSelectCitation}
            />
            {activeRow.detail && (
              <p className="text-[12.5px] text-muted-foreground">
                {activeRow.detail}
              </p>
            )}
          </div>
        )}

        {isWorking &&
          activeRow?.kind === 'think' &&
          activity.thoughts.length > 0 && (
            <LiveThoughts thoughts={activity.thoughts} />
          )}
      </div>
      <span role="status" className="sr-only">
        {isWorking ? activity.stage : ''}
      </span>
    </div>
  );
}

/** The running stage's icon in a soft ring that pulses while it works. */
function LiveStageIcon({ kind }: { kind: ActivityKind }) {
  const Icon = ROW_ICONS[kind];
  return (
    <span
      aria-hidden="true"
      className={cn(
        'relative flex size-6 shrink-0 items-center justify-center rounded-full border border-border bg-background',
        STAGE_TEXT[kind]
      )}
    >
      <Loader2 className="absolute inset-0 size-6 animate-spin opacity-40 motion-reduce:animate-none" strokeWidth={1.25} />
      <Icon className="size-3" />
    </span>
  );
}

function StageTrack({
  stages,
  rows,
}: {
  stages: ActivityKind[];
  rows: ActivityRow[];
}) {
  return (
    <ol
      className="mt-2.5 grid gap-1.5"
      style={{ gridTemplateColumns: `repeat(${stages.length}, minmax(0, 1fr))` }}
    >
      {stages.map((kind) => {
        const row = rows.find((candidate) => candidate.kind === kind);
        const isRunning = row?.isActive ?? false;
        const isDone = row !== undefined && !isRunning;
        const state = isRunning ? 'running' : isDone ? 'done' : 'waiting';
        return (
          <li
            key={kind}
            className={cn(
              'min-w-0 truncate text-[11.5px]',
              isRunning
                ? 'font-medium text-foreground'
                : isDone
                  ? 'text-muted-foreground'
                  : 'text-muted-foreground/70'
            )}
          >
            <span
              aria-hidden="true"
              className="relative mb-1 block h-1 overflow-hidden rounded-full bg-border"
            >
              {isDone && (
                <span
                  className={cn('absolute inset-0 rounded-full', STAGE_FILL[kind])}
                />
              )}
              {isRunning && (
                <span
                  className={cn(
                    'animate-groundly-stage absolute inset-y-0 w-[45%] rounded-full motion-reduce:left-0 motion-reduce:w-full',
                    STAGE_FILL[kind]
                  )}
                />
              )}
            </span>
            {STAGE_NAMES[kind]}
            <span className="sr-only">, {state}</span>
            {isDone && row.durationMs !== null && (
              <span className="ml-1 font-mono text-[10.5px] font-normal text-muted-foreground">
                {formatDuration(row.durationMs)}
              </span>
            )}
          </li>
        );
      })}
    </ol>
  );
}

function LiveThoughts({ thoughts }: { thoughts: ReasoningStep[] }) {
  const recent = thoughts.slice(-MAX_LIVE_THOUGHTS);
  const currentId = recent.at(-1)?.id;

  return (
    // column-reverse keeps the newest thought in view without scroll
    // handlers; older lines fade out at the top.
    <div className="mt-3 flex max-h-48 flex-col-reverse overflow-hidden mask-t-from-80%">
      <ol className="relative space-y-2 border-l border-border pl-3">
        {recent.map((thought) => {
          const isCurrent = thought.id === currentId;
          return (
            <li
              key={thought.id}
              className={cn(
                'animate-groundly-fade flex gap-2 text-[13px]',
                isCurrent ? 'text-foreground' : 'text-muted-foreground'
              )}
            >
              {isCurrent ? (
                <Loader2
                  aria-hidden="true"
                  className="mt-[3px] size-3 shrink-0 animate-spin motion-reduce:animate-none"
                />
              ) : (
                <Check
                  aria-hidden="true"
                  className="mt-[3px] size-3 shrink-0 text-stage-think"
                />
              )}
              <div className="min-w-0 flex-1">
                <span>{thought.title || 'Thinking'}</span>
                {isCurrent && thought.body && (
                  <ThoughtBody body={thought.body} className="mt-0.5" />
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** Seconds since this turn started; mounted only while it runs. */
function ElapsedTime() {
  const [seconds, setSeconds] = useState(0);

  useEffect(() => {
    const startedAt = Date.now();
    const timer = setInterval(
      () => setSeconds(Math.floor((Date.now() - startedAt) / 1000)),
      1000
    );
    return () => clearInterval(timer);
  }, []);

  return seconds > 0 ? (
    <span
      aria-hidden="true"
      className="shrink-0 font-mono text-[11.5px] text-muted-foreground tabular-nums"
    >
      {seconds}s
    </span>
  ) : null;
}

function ActivitySummary({
  activity,
  onSelectCitation,
}: {
  activity: ActivityView;
  onSelectCitation: (citation: CitationItem) => void;
}) {
  const [isOpen, setIsOpen] = useState(false);
  const { rows } = activity;
  const hasError = rows.some((row) => row.tone === 'error');
  const wasStopped = rows.some((row) => row.wasStopped);
  const noAnswerRow = rows.find(
    (row) => row.tone === 'warning' && row.kind !== 'check'
  );
  const searchRow = rows.find((row) => row.kind === 'search');
  const writeRow = rows.find((row) => row.kind === 'write');
  const checkRow = rows.find((row) => row.kind === 'check');
  const flaggedCount = activity.flaggedClaims.length;
  const isCautious = wasStopped || noAnswerRow !== undefined;
  // A plain answer leads with how long it took, like "Worked for 12s"; a
  // stopped, failed or empty one leads with what happened.
  const isPlain = !hasError && !isCautious;
  const lead =
    isPlain && activity.totalMs > 0
      ? `Worked for ${formatDuration(activity.totalMs)}`
      : activity.headline;
  const details = [
    isPlain && activity.totalMs > 0 ? activity.headline : null,
    activity.thoughts.length > 0
      ? `${activity.thoughts.length} ${activity.thoughts.length === 1 ? 'thought' : 'thoughts'}`
      : null,
  ].filter((part) => part !== null);

  const Icon = hasError
    ? TriangleAlert
    : isCautious
      ? CircleSlash
      : flaggedCount > 0
        ? TriangleAlert
        : ShieldCheck;
  const iconTone = hasError
    ? 'text-destructive'
    : isCautious || flaggedCount > 0
      ? 'text-warn'
      : 'text-muted-foreground';

  const checkLabel =
    !wasStopped && !hasError && checkRow
      ? flaggedCount > 0
        ? `${flaggedCount} to double-check`
        : 'checked'
      : null;

  return (
    <Collapsible
      open={isOpen}
      onOpenChange={setIsOpen}
      className="font-prose text-[13px]"
    >
      <CollapsibleTrigger
        className={cn(
          'group -ml-2 flex min-h-11 max-w-full items-center gap-2 rounded-lg px-2 py-1 text-left outline-none transition-colors hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-ring sm:min-h-8',
          TONE_CLASSES[activity.tone],
          activity.tone === 'neutral' && 'hover:text-foreground'
        )}
      >
        <Icon aria-hidden="true" className={cn('size-3.5 shrink-0', iconTone)} />
        <span className="min-w-0 truncate">
          <span className="text-foreground/80">{lead}</span>
          {details.map((part) => (
            <span key={part}>
              <span aria-hidden="true" className="px-1.5 opacity-50">
                ·
              </span>
              {part}
            </span>
          ))}
          {checkLabel && (
            <>
              <span aria-hidden="true" className="px-1.5 opacity-50">
                ·
              </span>
              <span className={flaggedCount > 0 ? 'text-warn' : undefined}>
                {checkLabel}
              </span>
            </>
          )}
        </span>
        <ChevronRight
          aria-hidden="true"
          className={cn(
            'size-3.5 shrink-0 opacity-60 transition-transform duration-200 motion-reduce:transition-none',
            isOpen && 'rotate-90'
          )}
        />
      </CollapsibleTrigger>

      <CollapsibleContent className="h-(--collapsible-panel-height) overflow-hidden transition-[height,opacity] duration-200 ease-out data-ending-style:h-0 data-ending-style:opacity-0 data-starting-style:h-0 data-starting-style:opacity-0 motion-reduce:transition-none">
        <div className="mt-1.5 mb-1 rounded-2xl border border-border/75 bg-card p-4 shadow-xs">
          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <ActivityStat
              label="Time"
              value={activity.totalMs > 0 ? formatDuration(activity.totalMs) : '–'}
            />
            <ActivityStat
              label="Documents"
              value={String(activity.sources.length)}
            />
            <ActivityStat
              label="Thoughts"
              value={String(activity.thoughts.length)}
            />
            <ActivityStat
              label="Check"
              value={
                checkRow && !wasStopped
                  ? flaggedCount > 0
                    ? `${flaggedCount} flagged`
                    : 'Passed'
                  : '–'
              }
              tone={flaggedCount > 0 ? 'warning' : 'neutral'}
            />
          </dl>

          <Section title="Steps">
            <StepTimeline rows={rows} totalMs={activity.totalMs} />
          </Section>

          {noAnswerRow?.detail && (
            <Section title="Why there's no answer">
              <p className="text-[12.5px] leading-relaxed text-muted-foreground">
                {noAnswerRow.detail}
              </p>
            </Section>
          )}

          {activity.sources.length > 0 && (
            <Section title="Documents read">
              <SourceChips
                sources={activity.sources}
                onSelectCitation={onSelectCitation}
              />
              {searchRow?.detail && (
                <p className="mt-2 text-[12.5px] leading-relaxed text-muted-foreground">
                  {searchRow.detail}
                </p>
              )}
            </Section>
          )}

          {activity.thoughts.length > 0 && (
            <Section title="How it reasoned" aside={writeRow?.detail}>
              <ThoughtList thoughts={activity.thoughts} />
            </Section>
          )}

          {checkRow && !wasStopped && (
            <Section title="Checked against the sources">
              {flaggedCount > 0 ? (
                <ul className="space-y-1.5">
                  {activity.flaggedClaims.map((claim) => (
                    <li
                      key={claim}
                      className="flex gap-2 rounded-xl bg-warn-soft px-3 py-2 text-[13px] leading-relaxed"
                    >
                      <TriangleAlert
                        aria-hidden="true"
                        className="mt-[3px] size-3.5 shrink-0 text-warn"
                      />
                      <span className="min-w-0 flex-1">
                        <q className="text-foreground/90">{claim}</q>
                        <span className="block text-[12px] text-warn">
                          The cited passage doesn&apos;t clearly say this. Open
                          the source to confirm.
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="flex gap-2 text-[13px] text-foreground/85">
                  <ShieldCheck
                    aria-hidden="true"
                    className="mt-[3px] size-3.5 shrink-0 text-stage-check"
                  />
                  {checkRow.detail ||
                    'Every statement matched its cited passage.'}
                </p>
              )}
            </Section>
          )}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}
