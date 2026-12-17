import { withTenantDb } from '../../db/client.js';
import { hydrateCitations } from '../../services/citations.js';
import type { JobView } from './types.js';
import type { JobRow } from './store.js';

export async function toView(userId: string, row: JobRow): Promise<JobView> {
  let result: JobView['result'] = null;
  if (row.result) {
    const stored = row.result;
    const [citations] = await withTenantDb(userId, (tx) =>
      hydrateCitations(tx, userId, [stored.citations])
    );
    result = { ...stored, citations: citations ?? [] };
  }
  return {
    id: row.id,
    status: row.status,
    question: row.question,
    done: row.done,
    total: row.total,
    fields: row.fields,
    estimate: row.estimate,
    review: row.review,
    result,
    errorMessage: row.errorMessage,
  };
}
