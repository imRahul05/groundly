/**
 * Document ingestion: upload, parse (LlamaParse webhooks or local parsers),
 * chunk, embed and activate versions. The implementation lives in
 * `./ingestion/`; this module is its public surface.
 *
 * - `ingestion/uploads.ts`       — upload entry points, retry, activation, reaper
 * - `ingestion/pipeline.ts`      — parse → chunk → embed → finalize a version
 * - `ingestion/webhook-jobs.ts`  — LlamaParse webhook handling and reconciliation
 * - `ingestion/orientation.ts`   — summary and suggested questions per document
 * - `ingestion/maintenance.ts`   — throttled background upkeep for in-progress uploads
 * - `ingestion/shared.ts`        — constants and helpers shared by the above
 */
export type { UploadInitResult } from './ingestion/shared.js';
export {
  activateDocumentVersion,
  initiateCommittedS3Upload,
  initiateDocumentUpload,
  reapStaleIngestions,
  retryDocumentVersion,
} from './ingestion/uploads.js';
export {
  handleLlamaParseWebhookEvent,
  reconcilePendingLlamaWebhookJobs,
} from './ingestion/webhook-jobs.js';
export { scheduleIngestionMaintenance } from './ingestion/maintenance.js';
