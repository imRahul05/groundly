/** Pure grouping of saved chats by when they were last used, in the reader's local time. */

export const CHAT_GROUP_LABELS = [
  'Today',
  'Yesterday',
  'Last 7 days',
  'Older',
] as const;

export type ChatGroupLabel = (typeof CHAT_GROUP_LABELS)[number];

export interface ChatGroup<T> {
  label: ChatGroupLabel;
  items: T[];
}

function startOfLocalDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/** Whole local calendar days between two moments; DST-safe because it counts dates, not hours. */
function daysBetween(from: Date, to: Date): number {
  const dayMs = 86_400_000;
  return Math.round((startOfLocalDay(to) - startOfLocalDay(from)) / dayMs);
}

export function getChatGroupLabel(updatedAt: string, now: Date): ChatGroupLabel {
  const updated = new Date(updatedAt);
  if (Number.isNaN(updated.getTime())) return 'Older';
  const days = daysBetween(updated, now);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days <= 7) return 'Last 7 days';
  return 'Older';
}

/**
 * Chats newest first, in the four groups; empty groups are left out.
 * `now` is a parameter so the result is the same for the same inputs.
 */
export function groupChatsByDay<T extends { updatedAt: string }>(
  chats: readonly T[],
  now: Date
): ChatGroup<T>[] {
  const sorted = [...chats].sort(
    (a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)
  );
  return CHAT_GROUP_LABELS.map((label) => ({
    label,
    items: sorted.filter((chat) => getChatGroupLabel(chat.updatedAt, now) === label),
  })).filter((group) => group.items.length > 0);
}
