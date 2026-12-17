import { pluralize, type RagGraphDeps } from '../context.js';

/** Counts documents as workers finish and resends the search step each time. */
export interface ReadProgress {
  start(total: number): void;
  finished(): void;
}

export function createReadProgress(deps: Pick<RagGraphDeps, 'onStep'>): ReadProgress {
  let total = 0;
  let done = 0;
  return {
    start(count) {
      total = count;
      done = 0;
    },
    finished() {
      done += 1;
      if (total === 0) {
        return;
      }
      deps.onStep({
        id: 'retrieve',
        label: 'Document search',
        detail: `Read ${done} of ${pluralize(total, 'document')}.`,
        status: 'running',
        progress: { done: Math.min(done, total), total },
      });
    },
  };
}
