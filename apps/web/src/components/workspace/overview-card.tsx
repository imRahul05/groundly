'use client';

import { useState, type ReactNode } from 'react';
import {
  ChevronRight,
  FileText,
  Gauge,
  Image as ImageIcon,
  Keyboard,
  Book,
  Loader2,
  PanelRight,
  TriangleAlert,
  type LucideIcon,
} from 'lucide-react';
import type {
  CitationItem,
  DocumentItem,
  DocumentVersionItem,
} from '@groundly/shared';
import { formatUsd } from '@/lib/format';
import { getReadingProgress } from '@/lib/document-progress';
import { cn } from '@/lib/utils';
import type { AnswerContext } from './answer-sources';
import { formatTokens } from '@/lib/usage-summary';
import type { ChatOverview } from './chat-overview';

/** Rows a section shows before its "See all". */
const SECTION_PREVIEW = 3;

interface OverviewCardProps {
  width: number;
  overview: ChatOverview;
  documents: DocumentItem[];
  selectedDocumentIds: string[];
  attachedImageNames?: readonly string[];
  latest: AnswerContext | null;
  chatCostUsd: number | null;
  onShowSources: () => void;
  onSelectCitation: (citation: CitationItem) => void;
  onOpenDocument: (
    doc: Pick<DocumentItem, 'id' | 'title'>,
    version: Pick<DocumentVersionItem, 'id' | 'versionNumber'>
  ) => void;
  onOpenLibrary: () => void;
  onOpenUsage: () => void;
  onOpenShortcuts: () => void;
}

/**
 * A compact card that floats at the top right of the chat: quick links, then
 * short lists of this chat's documents, the latest answer's sources and what
 * to double-check. It is as tall as its content and scrolls on its own.
 */
export function OverviewCard({
  width,
  overview,
  documents,
  selectedDocumentIds,
  attachedImageNames = [],
  latest,
  chatCostUsd,
  onShowSources,
  onSelectCitation,
  onOpenDocument,
  onOpenLibrary,
  onOpenUsage,
  onOpenShortcuts,
}: OverviewCardProps) {
  const isScoped = selectedDocumentIds.length > 0;
  const scopeDocuments = isScoped
    ? documents.filter((doc) => selectedDocumentIds.includes(doc.id))
    : documents.filter((doc) => doc.activeVersion !== null);
  const readingDocuments = documents.flatMap((doc) => {
    const progress = doc.latestVersion
      ? getReadingProgress(doc.latestVersion.status)
      : null;
    return progress ? [{ doc, progress }] : [];
  });
  const sources = latest?.sources ?? [];
  const chatFacts = [
    `${overview.questionCount} ${overview.questionCount === 1 ? 'question' : 'questions'}`,
    overview.totalTokens > 0
      ? `${formatTokens(overview.totalTokens)} tokens`
      : null,
    chatCostUsd !== null && chatCostUsd > 0 ? formatUsd(chatCostUsd) : null,
  ].filter((fact) => fact !== null);

  return (
    <aside
      id="overview-panel"
      aria-label="Overview"
      style={{ width }}
      className="absolute top-1 right-3 z-20 hidden max-h-[calc(100%-1rem)] flex-col lg:flex"
    >
      <div className="animate-groundly-fade min-h-0 overflow-y-auto rounded-xl border border-border/70 bg-panel py-1.5 shadow-sm">
        <p className="px-3 pt-1 pb-1 text-[11.5px] text-muted-foreground">
          Overview
        </p>
        <ul>
          <NavRow icon={PanelRight} label="Sources" onClick={onShowSources} />
          <NavRow icon={Book} label="Library" onClick={onOpenLibrary} />
          <NavRow icon={Gauge} label="Usage" onClick={onOpenUsage} />
          <NavRow
            icon={Keyboard}
            label="Shortcuts"
            onClick={onOpenShortcuts}
            hasChevron
          />
        </ul>

        <ListSection
          title={isScoped ? 'Documents in this chat' : 'Documents'}
          items={scopeDocuments}
          getKey={(doc) => doc.id}
          empty="No documents are ready yet"
          renderRow={(doc) => {
            const version = doc.activeVersion;
            return (
              <Row
                icon={FileText}
                label={doc.title}
                detail={
                  version
                    ? `${version.pageCount} ${version.pageCount === 1 ? 'page' : 'pages'}${overview.citedDocumentIds.includes(doc.id) ? ' · cited' : ''}`
                    : undefined
                }
                disabled={!version}
                onClick={() => version && onOpenDocument(doc, version)}
              />
            );
          }}
        />

        {readingDocuments.length > 0 && (
          <ListSection
            title="Still reading"
            items={readingDocuments}
            getKey={({ doc }) => doc.id}
            renderRow={({ doc, progress }) => (
              <Row
                icon={Loader2}
                iconClassName="animate-spin motion-reduce:animate-none"
                label={doc.title}
                detail={`step ${progress.step} of ${progress.total}`}
                onClick={onOpenLibrary}
              />
            )}
          />
        )}

        {attachedImageNames.length > 0 && (
          <ListSection
            title="Images in this chat"
            items={[...attachedImageNames]}
            getKey={(name) => name}
            renderRow={(name) => (
              <Row
                icon={ImageIcon}
                label={name}
                detail="attached"
                disabled
                onClick={() => {}}
              />
            )}
          />
        )}

        <ListSection
          title="Sources"
          items={sources}
          getKey={(citation) => citation.chunkId}
          empty="Ask a question to see its sources"
          renderRow={(citation) => (
            <Row
              badge={String(citation.index)}
              label={citation.documentTitle}
              detail={`p. ${citation.pageNumber}`}
              onClick={() => onSelectCitation(citation)}
            />
          )}
        />

        {overview.flaggedClaims.length > 0 && (
          <ListSection
            title="To double-check"
            items={overview.flaggedClaims}
            getKey={(claim) => claim}
            renderRow={(claim) => (
              <Row
                icon={TriangleAlert}
                iconClassName="text-warn"
                label={claim}
                onClick={() => {
                  const first = sources[0];
                  if (first) onSelectCitation(first);
                }}
              />
            )}
          />
        )}

        <section className="mt-1 border-t border-border/60 px-3 pt-2 pb-1">
          <h3 className="text-[11.5px] font-normal text-muted-foreground">
            This chat
          </h3>
          <p className="mt-0.5 truncate font-mono text-[11.5px] text-foreground/80">
            {chatFacts.join(' · ')}
          </p>
        </section>
      </div>
    </aside>
  );
}

interface NavRowProps {
  icon: LucideIcon;
  label: string;
  onClick: () => void;
  hasChevron?: boolean;
}

function NavRow({ icon: Icon, label, onClick, hasChevron = false }: NavRowProps) {
  return (
    <li>
      <button
        type="button"
        onClick={onClick}
        className="mx-1 flex h-8 w-[calc(100%-0.5rem)] items-center gap-2.5 rounded-md px-2 text-left text-[13px] text-foreground/90 outline-none transition-colors hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Icon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate">{label}</span>
        {hasChevron && (
          <ChevronRight
            aria-hidden="true"
            className="size-3.5 shrink-0 text-muted-foreground"
          />
        )}
      </button>
    </li>
  );
}

interface ListSectionProps<T> {
  title: string;
  items: T[];
  getKey: (item: T) => string;
  renderRow: (item: T) => ReactNode;
  /** Shown in place of rows when there are none; without it the section is left out. */
  empty?: string;
}

/** A small grey header with a count, a few rows and "See all" for the rest. */
function ListSection<T>({ title, items, getKey, renderRow, empty }: ListSectionProps<T>) {
  const [isShowingAll, setIsShowingAll] = useState(false);
  if (items.length === 0 && !empty) return null;
  const visible = isShowingAll ? items : items.slice(0, SECTION_PREVIEW);

  return (
    <section className="mt-1 border-t border-border/60 pt-1.5">
      <h3 className="flex items-baseline gap-1.5 px-3 pb-0.5 text-[11.5px] font-normal text-muted-foreground">
        {title}
        {items.length > 0 && (
          <span className="font-mono text-[10.5px] tabular-nums">{items.length}</span>
        )}
      </h3>
      {items.length === 0 ? (
        <p className="px-3 py-1 text-[12.5px] text-muted-foreground">{empty}</p>
      ) : (
        <ul>
          {visible.map((item) => (
            <li key={getKey(item)}>{renderRow(item)}</li>
          ))}
        </ul>
      )}
      {items.length > SECTION_PREVIEW && (
        <button
          type="button"
          aria-expanded={isShowingAll}
          onClick={() => setIsShowingAll((showing) => !showing)}
          className="mx-1 mb-0.5 rounded-md px-2 py-1 text-[11.5px] text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          {isShowingAll ? 'Show fewer' : 'See all'}
        </button>
      )}
    </section>
  );
}

interface RowProps {
  label: string;
  detail?: string;
  icon?: LucideIcon;
  iconClassName?: string;
  /** A short mark in place of an icon, like a source number. */
  badge?: string;
  disabled?: boolean;
  onClick: () => void;
}

/** One line: icon, label and a faint detail, cut short when it runs out of room. */
function Row({
  label,
  detail,
  icon: Icon,
  iconClassName,
  badge,
  disabled,
  onClick,
}: RowProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={label}
      className="mx-1 flex h-8 w-[calc(100%-0.5rem)] items-center gap-2.5 rounded-md px-2 text-left outline-none transition-colors hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60 disabled:hover:bg-transparent"
    >
      {badge ? (
        <span
          aria-hidden="true"
          className="flex size-4 shrink-0 items-center justify-center rounded bg-muted font-mono text-[10px] text-foreground/80 tabular-nums"
        >
          {badge}
        </span>
      ) : (
        Icon && (
          <Icon
            aria-hidden="true"
            className={cn('size-3.5 shrink-0 text-muted-foreground', iconClassName)}
          />
        )
      )}
      <span className="min-w-0 flex-1 truncate text-[13px] text-foreground/90">
        {label}
        {detail && (
          <span className="ml-1.5 font-mono text-[11px] text-muted-foreground">
            {detail}
          </span>
        )}
      </span>
    </button>
  );
}
