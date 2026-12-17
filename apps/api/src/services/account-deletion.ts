import { eq } from 'drizzle-orm';
import { withTenantDb } from '../db/client.js';
import { documentVersions, users } from '../db/schema.js';
import { listJobIds, removeJobThreads } from '../langgraph/jobs/cleanup.js';
import type { JobRuntime } from '../langgraph/jobs/types.js';
import { saveDemoUsageForDeletedAccount } from './demo-quota.js';

/**
 * Deletes the account row (everything else cascades) and returns the stored
 * file paths to remove. Saved job steps hold document text and live outside
 * the cascade, so they go first: if that fails the account is kept and the
 * request can be retried. A missing jobs table or checkpoint schema is fine.
 */
export async function deleteAccountData(userId: string, runtime: JobRuntime): Promise<string[]> {
  const jobIds = await withTenantDb(userId, (tx) => listJobIds(tx, userId));
  await removeJobThreads(runtime, jobIds);

  const filePaths = await withTenantDb(userId, async (tx) => {
    const versions = await tx
      .select({ storagePath: documentVersions.storagePath })
      .from(documentVersions)
      .where(eq(documentVersions.userId, userId));
    await saveDemoUsageForDeletedAccount(tx, userId);
    await tx.delete(users).where(eq(users.id, userId));
    return versions.map((v) => v.storagePath);
  });

  // A step that was still running may have saved a checkpoint meanwhile.
  await removeJobThreads(runtime, jobIds);
  return filePaths;
}
