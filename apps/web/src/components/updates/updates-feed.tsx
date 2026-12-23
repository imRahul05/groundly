'use client';

import { useState } from 'react';
import { ArrowUpRight, Loader2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';
import { fetchUpdatesPage } from '@/lib/api/updates.api';
import {
  UPDATE_CATEGORIES,
  type UpdateCategory,
  type UpdateCategoryFilter,
  type UpdateDayGroup,
  type UpdatesPageResponse,
} from '@/lib/updates-parser';
import { cn } from '@/lib/utils';

interface UpdatesFeedProps {
  initialPage: UpdatesPageResponse;
  pageSize: number;
}

const FILTER_OPTIONS: ReadonlyArray<{
  value: UpdateCategoryFilter;
  label: string;
}> = [
  { value: UPDATE_CATEGORIES.ALL, label: 'All' },
  { value: UPDATE_CATEGORIES.NEW, label: 'New' },
  { value: UPDATE_CATEGORIES.IMPROVED, label: 'Improved' },
  { value: UPDATE_CATEGORIES.FIXED, label: 'Fixed' },
  { value: UPDATE_CATEGORIES.PERFORMANCE, label: 'Performance' },
  { value: UPDATE_CATEGORIES.SECURITY, label: 'Security' },
];

const CATEGORY_LABELS: Record<UpdateCategory, string> = {
  [UPDATE_CATEGORIES.NEW]: 'New',
  [UPDATE_CATEGORIES.IMPROVED]: 'Improved',
  [UPDATE_CATEGORIES.FIXED]: 'Fixed',
  [UPDATE_CATEGORIES.PERFORMANCE]: 'Performance',
  [UPDATE_CATEGORIES.SECURITY]: 'Security',
};

const CATEGORY_BADGE_STYLES: Record<UpdateCategory, string> = {
  [UPDATE_CATEGORIES.NEW]:
    'border-blue-500/30 bg-blue-500/10 text-blue-700 dark:text-blue-300',
  [UPDATE_CATEGORIES.IMPROVED]:
    'border-border bg-muted/60 text-foreground/80',
  [UPDATE_CATEGORIES.FIXED]:
    'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300',
  [UPDATE_CATEGORIES.PERFORMANCE]:
    'border-purple-500/30 bg-purple-500/10 text-purple-700 dark:text-purple-300',
  [UPDATE_CATEGORIES.SECURITY]:
    'border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300',
};

function mergeDayGroups(
  existing: readonly UpdateDayGroup[],
  incoming: readonly UpdateDayGroup[]
): UpdateDayGroup[] {
  const byDate = new Map<string, UpdateDayGroup>();
  for (const day of existing) {
    byDate.set(day.date, day);
  }
  for (const day of incoming) {
    const prev = byDate.get(day.date);
    if (!prev) {
      byDate.set(day.date, day);
    } else {
      const seen = new Set(prev.entries.map((entry) => entry.id));
      byDate.set(day.date, {
        ...prev,
        entries: [
          ...prev.entries,
          ...day.entries.filter((entry) => !seen.has(entry.id)),
        ],
      });
    }
  }
  return Array.from(byDate.values()).sort((a, b) =>
    b.date.localeCompare(a.date)
  );
}

export function UpdatesFeed({ initialPage, pageSize }: UpdatesFeedProps) {
  const [category, setCategory] = useState<UpdateCategoryFilter>(
    UPDATE_CATEGORIES.ALL
  );
  const [days, setDays] = useState<UpdateDayGroup[]>(initialPage.days);
  const [totalDays, setTotalDays] = useState(initialPage.totalDays);
  const [hasMore, setHasMore] = useState(initialPage.hasMore);
  const [nextOffset, setNextOffset] = useState<number | null>(
    initialPage.nextOffset
  );
  const [isLoadingFilter, setIsLoadingFilter] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  async function handleSelectCategory(nextCategory: UpdateCategoryFilter) {
    if (nextCategory === category || isLoadingFilter) return;
    setCategory(nextCategory);
    setErrorMessage(null);

    if (nextCategory === UPDATE_CATEGORIES.ALL) {
      setDays(initialPage.days);
      setTotalDays(initialPage.totalDays);
      setHasMore(initialPage.hasMore);
      setNextOffset(initialPage.nextOffset);
      return;
    }

    setIsLoadingFilter(true);
    try {
      const page = await fetchUpdatesPage({
        offset: 0,
        limit: pageSize,
        category: nextCategory,
      });
      setDays(page.days);
      setTotalDays(page.totalDays);
      setHasMore(page.hasMore);
      setNextOffset(page.nextOffset);
    } catch {
      setErrorMessage('Could not load filtered updates. Please try again.');
    } finally {
      setIsLoadingFilter(false);
    }
  }

  async function handleLoadMore() {
    if (!hasMore || nextOffset === null || isLoadingMore) return;
    setIsLoadingMore(true);
    setErrorMessage(null);
    try {
      const page = await fetchUpdatesPage({
        offset: nextOffset,
        limit: pageSize,
        category,
      });
      setDays((prev) => mergeDayGroups(prev, page.days));
      setTotalDays(page.totalDays);
      setHasMore(page.hasMore);
      setNextOffset(page.nextOffset);
    } catch {
      setErrorMessage('Could not load earlier updates. Please try again.');
    } finally {
      setIsLoadingMore(false);
    }
  }

  return (
    <div className="space-y-10">
      {/* Category Filters */}
      <div
        role="tablist"
        aria-label="Filter updates by category"
        className="flex flex-wrap items-center gap-1.5"
      >
        {FILTER_OPTIONS.map((option) => {
          const isSelected = category === option.value;
          return (
            <Button
              key={option.value}
              type="button"
              role="tab"
              aria-selected={isSelected}
              variant={isSelected ? 'default' : 'ghost'}
              size="sm"
              disabled={isLoadingFilter}
              onClick={() => void handleSelectCategory(option.value)}
              className={cn(
                'h-8 rounded-full px-3.5 text-xs font-medium',
                !isSelected && 'text-muted-foreground hover:text-foreground'
              )}
            >
              {option.label}
            </Button>
          );
        })}
      </div>

      {errorMessage && (
        <p className="rounded-lg border border-destructive/30 bg-destructive/5 px-3.5 py-2.5 text-xs text-destructive">
          {errorMessage}
        </p>
      )}

      {isLoadingFilter ? (
        <div className="flex items-center gap-2 py-12 text-sm text-muted-foreground">
          <Loader2 className="size-4 animate-spin" />
          Loading updates…
        </div>
      ) : days.length === 0 ? (
        <p className="py-12 text-sm text-muted-foreground">
          No updates in this category yet.
        </p>
      ) : (
        <div className="space-y-12">
          {days.map((day, dayIdx) => (
            <section
              key={day.date}
              aria-labelledby={`day-${day.date}`}
              className="space-y-8"
            >
              {dayIdx > 0 && <Separator className="bg-border/60" />}
              <div className="grid grid-cols-1 gap-6 md:grid-cols-[150px_1fr] md:gap-10">
                <div className="md:sticky md:top-8 md:self-start">
                  <time
                    id={`day-${day.date}`}
                    dateTime={day.date}
                    className="font-mono text-xs tracking-wide text-muted-foreground"
                  >
                    {day.formattedDate}
                  </time>
                </div>

                <div className="space-y-8">
                  {day.entries.map((entry) => (
                    <article key={entry.id} className="space-y-2.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge
                          variant="outline"
                          className={cn(
                            'h-5 px-2 font-mono text-[10px] font-medium',
                            CATEGORY_BADGE_STYLES[entry.category]
                          )}
                        >
                          {CATEGORY_LABELS[entry.category]}
                        </Badge>
                        {entry.prNumbers.length > 0 && (
                          <span className="font-mono text-[11px] text-muted-foreground">
                            {entry.prNumbers.map((n) => `#${n}`).join(' · ')}
                          </span>
                        )}
                      </div>

                      <h2 className="text-lg font-semibold tracking-tight text-foreground">
                        {entry.title}
                      </h2>

                      {entry.body && (
                        <p className="text-[15px] leading-relaxed text-muted-foreground">
                          {entry.body}
                        </p>
                      )}

                      <div className="pt-0.5">
                        <a
                          href={entry.githubUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground underline decoration-border underline-offset-4 transition-colors hover:text-foreground hover:decoration-foreground"
                        >
                          View on GitHub
                          <ArrowUpRight className="size-3" />
                        </a>
                      </div>
                    </article>
                  ))}
                </div>
              </div>
            </section>
          ))}
        </div>
      )}

      {/* Progressive Pagination Footer */}
      {!isLoadingFilter && days.length > 0 && (
        <div className="flex flex-col items-center gap-3 border-t border-border/60 pt-8">
          <p className="font-mono text-xs text-muted-foreground">
            Showing {days.length} of {totalDays}{' '}
            {totalDays === 1 ? 'release day' : 'release days'}
          </p>
          {hasMore && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isLoadingMore}
              onClick={() => void handleLoadMore()}
              className="h-9 rounded-full px-5 text-xs"
            >
              {isLoadingMore ? (
                <>
                  <Loader2 className="mr-1.5 size-3.5 animate-spin" />
                  Loading earlier updates…
                </>
              ) : (
                'Load earlier updates'
              )}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
