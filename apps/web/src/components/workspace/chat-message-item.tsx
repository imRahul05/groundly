'use client';

import { memo } from 'react';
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
import { ExternalSourcesFooter } from '@/components/ai-elements/external-sources';
import { CitedMarkdown } from '@/components/ai-elements/inline-citation';
import { CheckpointDivider } from '@/components/ai-elements/checkpoint';
import {
  CopyActionButton,
  MessageAction,
  MessageActions,
} from '@/components/ai-elements/message-actions';
import {
  extractMessageView,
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
export const ChatMessageItem = memo(function ChatMessageItem({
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
  const isOutOfScope =
    view.trace.length === 1 &&
    view.trace[0]?.id === 'route' &&
    view.trace[0]?.status === 'abstained';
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
          <div className="max-w-[85%] space-y-2 rounded-2xl bg-sunk px-4 py-2.5 text-[15px] leading-relaxed text-foreground">
            {view.attachedImages.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {view.attachedImages.map((img, imgIdx) => (
                  <div
                    key={`${msg.id}-img-${imgIdx}`}
                    className="overflow-hidden rounded-lg border border-border/70 bg-background/60"
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={img.url}
                      alt={img.filename}
                      className="max-h-40 max-w-52 object-cover"
                    />
                    <div className="max-w-52 truncate border-t border-border/60 px-2 py-1 font-mono text-[10.5px] text-muted-foreground">
                      {img.filename}
                    </div>
                  </div>
                ))}
              </div>
            )}
            {view.text && <p className="whitespace-pre-wrap">{view.text}</p>}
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
          <div className="space-y-4">
            <CitedMarkdown
              content={view.text}
              citations={view.citations}
              externalSources={view.externalSources}
              isStreaming={isLive}
              onSelectCitation={onSelectCitation}
            />
            {view.externalSources.length > 0 && (
              <ExternalSourcesFooter sources={view.externalSources} />
            )}

            {isAbstained && (
              <div className="flex gap-3 rounded-xl bg-warn-soft px-3.5 py-3">
                <ShieldAlert
                  aria-hidden="true"
                  className="mt-0.5 size-4 shrink-0 text-warn"
                />
                <div className="min-w-0 space-y-1 font-prose text-[13px] leading-relaxed">
                  <p className="font-medium text-foreground">
                    {isOutOfScope
                      ? 'This question is outside your documents'
                      : "This isn't in your documents"}
                  </p>
                  <p className="text-foreground/75">
                    Groundly answers only from what you uploaded. Try naming the
                    document with @, asking it another way, or adding the file
                    that covers it in the Library.
                  </p>
                </div>
              </div>
            )}

            {(view.citations.length > 0 || verificationNotice !== null) && (
              <div className="space-y-2.5 border-t border-line pt-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {!isAbstained &&
                    (citedSources.length > 0 || uncitedSources.length > 0) && (
                      <button
                        type="button"
                        onClick={() => onToggleCitations(msg.id)}
                        aria-expanded={isCitationsExpanded}
                        className="inline-flex cursor-pointer items-center gap-1.5 rounded-full border border-border/80 bg-muted/40 px-2.5 py-1 font-mono text-[10.5px] font-medium text-foreground/85 transition-colors hover:border-foreground/35 hover:bg-muted"
                      >
                        <FileText className="h-3 w-3 text-muted-foreground" />
                        <span>
                          {citedSources.length > 0
                            ? `${citedSources.length} ${
                                citedSources.length === 1 ? 'citation' : 'citations'
                              }`
                            : `${uncitedSources.length} retrieved`}
                        </span>
                        <ChevronDown
                          className={`h-3 w-3 text-muted-foreground transition-transform duration-200 ${
                            isCitationsExpanded ? 'rotate-180' : 'rotate-0'
                          }`}
                        />
                      </button>
                    )}
                  {(verificationNotice ||
                    (view.confidence && !isAbstained && !isCheckedSummary)) && (
                    <div className="flex flex-wrap items-center gap-2">
                      {verificationNotice && (
                        <Badge
                          variant="outline"
                          title={verificationNotice.title}
                          className="gap-1 border-warn/40 bg-warn-soft text-[10.5px] text-warn"
                        >
                          <AlertTriangle className="h-3 w-3" />
                          {verificationNotice.label}
                        </Badge>
                      )}
                      {view.confidence && !isAbstained && !isCheckedSummary && (
                        <span className="inline-flex items-center gap-1 font-mono text-[10.5px] text-muted-foreground">
                          <ShieldCheck className="h-3 w-3" />
                          {view.confidence} grounding
                        </span>
                      )}
                    </div>
                  )}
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
                        <span className="font-semibold">[{c.index}]</span>
                        <span className="max-w-36 truncate">{c.documentTitle}</span>
                        <span className="text-muted-foreground">
                          v{c.versionNumber}·p.{c.pageNumber}
                        </span>
                      </button>
                    ))}

                    {uncitedSources.length > 0 && (
                      <button
                        type="button"
                        onClick={() => onToggleUncited(msg.id)}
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
                          <span className="max-w-36 truncate">{c.documentTitle}</span>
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
              <MessageActions className="-ml-1.5">
                <CopyActionButton
                  text={stripChartHints(view.text)}
                  tooltip="Copy answer"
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
                  </MessageAction>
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
});
