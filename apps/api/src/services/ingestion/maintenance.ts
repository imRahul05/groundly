import { runInBackground } from '../../lib/background.js';
import { reconcilePendingLlamaWebhookJobs } from './webhook-jobs.js';
import { reapStaleIngestions } from './uploads.js';

/** Minimum gap between maintenance runs for one user on one instance. */
const MAINTENANCE_INTERVAL_MS = 10_000;
const MAX_TRACKED_USERS = 5_000;
const lastMaintenanceAt = new Map<string, number>();

/**
 * Reconciles LlamaParse jobs whose webhook never arrived and fails versions
 * stuck past the timeout. Called from the document-list endpoint only while
 * something is still processing, throttled per user, and run after the
 * response is sent so the list poll itself stays a plain, fast read. Any
 * status change shows up on the client's next poll.
 */
export function scheduleIngestionMaintenance(userId: string): void {
  const now = Date.now();
  const last = lastMaintenanceAt.get(userId) ?? 0;
  if (now - last < MAINTENANCE_INTERVAL_MS) {
    return;
  }
  if (lastMaintenanceAt.size >= MAX_TRACKED_USERS) {
    lastMaintenanceAt.clear();
  }
  lastMaintenanceAt.set(userId, now);

  runInBackground(
    (async () => {
      await reconcilePendingLlamaWebhookJobs(userId);
      await reapStaleIngestions(userId);
    })(),
    'ingestion-maintenance'
  );
}
