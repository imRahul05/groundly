/** The short label on a file icon: the extension in capitals, such as "PDF". */
export function getFileLabel(filename: string): string {
  const dot = filename.lastIndexOf('.');
  const extension = dot > 0 ? filename.slice(dot + 1) : '';
  return extension.slice(0, 4).toUpperCase() || 'FILE';
}

export type FileKind = 'pdf' | 'docx' | 'csv' | 'other';

export function getFileKind(filename: string): FileKind {
  const label = getFileLabel(filename);
  if (label === 'PDF') return 'pdf';
  if (label === 'DOCX' || label === 'DOC') return 'docx';
  if (label === 'CSV') return 'csv';
  return 'other';
}

/** "Dec 14", "Dec 14, 2025" for another year, "Just now" within a minute. */
export function formatShortDate(iso: string, now: Date = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  if (now.getTime() - date.getTime() < 60_000) return 'Just now';
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    ...(date.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }),
  });
}

export function formatLongDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}
