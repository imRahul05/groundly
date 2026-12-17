import { DOCUMENT_STATUSES, type DocumentStatus } from '@groundly/shared';

/** The steps a new upload goes through before answers can use it. */
const READING_STEPS: ReadonlyArray<{ status: DocumentStatus; label: string }> = [
  { status: DOCUMENT_STATUSES.QUEUED, label: 'Waiting to start' },
  { status: DOCUMENT_STATUSES.PARSING, label: 'Reading the pages' },
  { status: DOCUMENT_STATUSES.CHUNKING, label: 'Splitting into passages' },
  { status: DOCUMENT_STATUSES.EMBEDDING, label: 'Indexing for search' },
];

export interface ReadingProgress {
  /** 1-based step number. */
  step: number;
  total: number;
  label: string;
}

/** Where a version is on its way to ready; null once it is ready or failed. */
export function getReadingProgress(status: DocumentStatus): ReadingProgress | null {
  const index = READING_STEPS.findIndex((candidate) => candidate.status === status);
  const current = READING_STEPS[index];
  if (!current) return null;
  return { step: index + 1, total: READING_STEPS.length, label: current.label };
}

export function isStillReading(status: DocumentStatus | undefined): boolean {
  return status !== undefined && getReadingProgress(status) !== null;
}
