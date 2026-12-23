import { httpRequest } from './http';
import {
  updatesPageResponseSchema,
  type UpdateCategoryFilter,
  type UpdatesPageResponse,
} from '@/lib/updates-parser';

export function fetchUpdatesPage(params: {
  offset: number;
  limit: number;
  category: UpdateCategoryFilter;
}): Promise<UpdatesPageResponse> {
  const search = new URLSearchParams({
    offset: String(params.offset),
    limit: String(params.limit),
    category: params.category,
  });
  return httpRequest<UpdatesPageResponse>(`/api/updates?${search.toString()}`, {
    method: 'GET',
    schema: updatesPageResponseSchema,
  });
}
