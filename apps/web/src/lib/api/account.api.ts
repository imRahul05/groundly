import { usageSummaryResponseSchema, type UsageSummaryResponse } from '@groundly/shared';
import { httpRequest } from './http';

export async function fetchUsageSummary(): Promise<UsageSummaryResponse> {
  return httpRequest('/api/account/usage', { schema: usageSummaryResponseSchema });
}
