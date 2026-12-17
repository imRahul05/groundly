'use client';

import {
  AlertTriangle,
  BookOpen,
  ChevronDown,
  FileText,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import {
  CONFIDENCE_LEVELS,
  stripChartHints,
  type CitationItem,
} from '@groundly/shared';
import { Badge } from '@/components/ui/badge';
import { Activity } from '@/components/ai-elements/activity';
import { CitedMarkdown } from '@/components/ai-elements/inline-citation';
import { CheckpointDivider } from '@/components/ai-elements/checkpoint';
import {
  CopyActionButton,
  MessageAction,
  MessageActions,
} from '@/components/ai-elements/message-actions';
import {
  extractMessageView,
  findModelLabel,
  getAnswerModelId,
  getVerificationNotice,
  type GroundlyUIMessage,
} from './chat-message-view';

interface ChatMessageItemProps {
  msg: GroundlyUIMessage;
  index: number;
  /** Set when this answer used a different model than the one before it. */
  switchedToModel: string | null;
  messageCount: number;
  isStreaming: boolean;
  isCitationsExpanded: boolean;
  isUncitedExpanded: boolean;
  isRewindPending: boolean;
  onToggleCitations: (messageId: string) => void;
  onToggleUncited: (messageId: string) => void;
  onSelectCitation: (citation: CitationItem) => void;
  onRegenerate: (assistantIndex: number) => void;
  onRestoreCheckpoint: (targetMessageId: string, uiMessageId: string) => void;
}

/**
 * Renders one chat turn: the user's prompt, or the assistant's answer with
 * its activity, citations, verification badges and actions.
 */
export function ChatMessageItem({
  msg,
  index,
  switchedToModel,
  messageCount,
  isStreaming,
  isCitationsExpanded,
  isUncitedExpanded,
  isRewindPending,
  onToggleCitations,
  onToggleUncited,
  onSelectCitation,
  onRegenerate,
  onRestoreCheckpoint,
}: ChatMessageItemProps) {
  const view = extractMessageView(msg);
  const isLastMessage = index === messageCount - 1;
  const isLive = isStreaming && isLastMessage;
  const isAssistant = msg.role === 'assistant';
  const isAbstained =
    view.confidence === CONFIDENCE_LEVELS.ABSTAINED ||
    Boolean(view.verification?.wasSelfAbstained);
  const verificationNotice = getVerificationNotice(
    view.verification,
    view.trace
  );
  // The summary line already says "checked against its sources" for these.
  const isCheckedSummary =
    view.confidence === CONFIDENCE_LEVELS.HIGH &&
    view.trace.some(
      (step) =>
        step.id === 'claim-check' &&
        step.status === 'done' &&
        !step.flaggedClaims?.length
    );
  const answerModelLabel = findModelLabel(getAnswerModelId(view));
  const citedSources = view.verification
    ? view.citations.filter((c) =>
        view.verification?.citedIndices.includes(c.index)
      )
    : view.citations;
  const uncitedSources = view.verification
    ? view.citations.filter(
        (c) =>
          !view.verification?.citedIndices.includes(c.index)
      )
    : [];
  const checkpointTargetId =
    view.persistedAssistantId ?? msg.id;

  return (
    <div className="space-y-3">
      {msg.role === 'user' ? (
        <div className="group flex items-center justify-end gap-1.5">
          <div className="opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
            <CopyActionButton
              text={view.text}
              tooltip="Copy prompt"
              className="h-7 w-7 px-0"
            />
          </div>
          <div className="max-w-[85%] rounded-2xl bg-foreground px-4 py-2.5 font-prose text-[14.5px] leading-relaxed text-background">
            {view.text}
          </div>
        </div>
      ) : (
        <div className="space-y-2.5">
          {switchedToModel && (
            <div className="flex items-center gap-3 font-mono text-[10.5px] text-muted-foreground">
              <span className="h-px flex-1 bg-border/70" aria-hidden="true" />
              Switched to {switchedToModel}
              <span className="h-px flex-1 bg-border/70" aria-hidden="true" />
            </div>
          )}
          <Activity
            steps={view.trace}
            reasoning={view.reasoning}
            citations={view.citations}
            isLive={isLive}
            hasAnswer={view.text.length > 0}
            onSelectCitation={onSelectCitation}
          />

          {view.text.length > 0 && (
          <div className="rounded-2xl border border-border/75 bg-card px-5 py-4.5 sm:px-6 sm:py-5 shadow-2xs space-y-4">
            <CitedMarkdown
              content={view.text}
              citations={view.citations}
              isStreaming={isLive}
              onSelectCitation={onSelectCitation}
            />

            {(view.citations.length > 0 ||
              isAbstained ||
              verificationNotice !== null) && (
              <div className="space-y-2.5 border-t border-border/60 pt-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {isAbstained ? (
                      <Badge
                        variant="outline"
                        className="gap-1 border-amber-500/40 text-[10px] text-amber-700 dark:text-amber-400"
                      >
                        <ShieldAlert className="h-3 w-3" />
                        {view.trace.length === 1 &&
                        view.trace[0]?.id === 'route' &&
                        view.trace[0]?.status === 'abstained'
                          ? 'Outside document scope'
                          : 'Not mentioned in your documents'}
                      </Badge>
                    ) : (
                      (citedSources.length > 0 ||
                        uncitedSources.length > 0) && (
                        <button
                          type="button"
                          onClick={() =>
                            onToggleCitations(msg.id)
                          }
                          aria-expanded={isCitationsExpanded}
                          className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-border/80 bg-muted/40 px-2.5 py-1 font-mono text-[10.5px] font-medium text-foreground/85 transition-colors hover:border-foreground/35 hover:bg-muted"
                        >
                          <FileText className="h-3 w-3 text-muted-foreground" />
                          <span>
                            {citedSources.length > 0
                              ? `${citedSources.length} ${
                                  citedSources.length === 1
                                    ? 'citation'
                                    : 'citations'
                                }`
                              : `${uncitedSources.length} retrieved`}
                          </span>
                          <ChevronDown
                            className={`h-3 w-3 text-muted-foreground transition-transform duration-200 ${
                              isCitationsExpanded
                                ? 'rotate-180'
                                : 'rotate-0'
                            }`}
                          />
                        </button>
                      )
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {verificationNotice && (
                      <Badge
                        variant="outline"
                        title={verificationNotice.title}
                        className="gap-1 border-amber-500/40 bg-amber-500/10 text-[10px] text-amber-700 dark:text-amber-400"
                      >
                        <AlertTriangle className="h-3 w-3" />
                        {verificationNotice.label}
                      </Badge>
                    )}

                    {view.confidence && !isAbstained && !isCheckedSummary && (
                      <span className="inline-flex items-center gap-1 font-mono text-[10px] text-muted-foreground">
                        <ShieldCheck className="h-3 w-3" />
                        {view.confidence} grounding
                      </span>
                    )}
                  </div>
                </div>

                {!isAbstained && isCitationsExpanded && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    {citedSources.map((c) => (
                      <button
                        key={c.chunkId}
                        type="button"
                        onClick={() => onSelectCitation(c)}
                        className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-border/80 bg-muted/40 px-2 py-0.5 font-mono text-[10px] text-foreground/85 transition-colors hover:border-foreground/40 hover:bg-muted"
                      >
                        <span className="font-semibold">
                          [{c.index}]
                        </span>
                        <span className="max-w-36 truncate">
                          {c.documentTitle}
                        </span>
                        <span className="text-muted-foreground">
                          v{c.versionNumber}·p.{c.pageNumber}
                        </span>
                      </button>
                    ))}

                    {uncitedSources.length > 0 && (
                      <button
                        type="button"
                        onClick={() =>
                          onToggleUncited(msg.id)
                        }
                        className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-dashed border-border/70 px-2 py-0.5 font-mono text-[10px] text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground"
                        title="Retrieved context passages not explicitly cited in this answer"
                      >
                        {isUncitedExpanded
                          ? 'Hide retrieved'
                          : `+${uncitedSources.length} retrieved`}
                      </button>
                    )}

                    {isUncitedExpanded &&
                      uncitedSources.map((c) => (
                        <button
                          key={c.chunkId}
                          type="button"
                          onClick={() => onSelectCitation(c)}
                          className="inline-flex cursor-pointer items-center gap-1 rounded-md border border-dashed border-border/70 bg-muted/20 px-2 py-0.5 font-mono text-[10px] text-muted-foreground transition-colors hover:border-foreground/30 hover:text-foreground"
                        >
                          <span>[{c.index}]</span>
                          <span className="max-w-36 truncate">
                            {c.documentTitle}
                          </span>
                          <span>
                            v{c.versionNumber}·p.{c.pageNumber}
                          </span>
                        </button>
                      ))}
                  </div>
                )}
              </div>
            )}
          </div>
          )}

          {!isLive &&
            view.text.trim().length > 0 && (
              <MessageActions className="px-1">
                <CopyActionButton
                  text={stripChartHints(view.text)}
                  tooltip="Copy answer"
                  showLabel
                />

                <MessageAction
                  label="Regenerate response"
                  tooltip="Regenerate response"
                  onClick={() =>
                    onRegenerate(index)
                  }
                  disabled={
                    isStreaming ||
                    isRewindPending
                  }
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>Regenerate</span>
                </MessageAction>

                {citedSources.length > 0 && (
                  <MessageAction
                    label="Inspect cited sources"
                    tooltip="Open cited source passage"
                    onClick={() => {
                      const firstSource = citedSources[0];
                      if (firstSource) {
                        onSelectCitation(firstSource);
                      }
                    }}
                  >
                    <BookOpen className="h-3.5 w-3.5" />
                    <span>Inspect sources</span>
                  </MessageAction>
                )}

                {answerModelLabel && (
                  <span className="ml-auto self-center font-mono text-[10.5px] text-muted-foreground">
                    {answerModelLabel}
                  </span>
                )}
              </MessageActions>
            )}

          {isAssistant &&
            !isLastMessage &&
            !isStreaming && (
              <CheckpointDivider
                onRestore={() =>
                  onRestoreCheckpoint(
                    checkpointTargetId,
                    msg.id
                  )
                }
                isRestoring={isRewindPending}
              />
            )}
        </div>
      )}
    </div>
  );
}
