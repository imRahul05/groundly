import { waitUntil } from '@vercel/functions';

/**
 * Keeps a promise alive after the HTTP response has been sent. On Vercel the
 * function would otherwise be frozen as soon as the response ends; locally
 * the promise simply runs to completion. Failures are logged, never thrown.
 */
export function runInBackground(job: Promise<unknown>, label = 'background'): void {
  const guarded = job.catch((err: unknown) => {
    console.error(`[${label}] background job failed:`, err);
  });
  if (process.env.VERCEL === '1') {
    waitUntil(guarded);
  }
}
