import { z } from 'zod';
import { buildSessionKeyHeaders } from '../session-keys';
import { getNeonAuthBearerToken } from '../auth/client';

const apiErrorSchema = z.object({
  error: z.string(),
});

export interface ApiRequestError {
  status: number;
  message: string;
}

function createApiError(status: number, message: string): Error & ApiRequestError {
  const err = new Error(message) as Error & ApiRequestError;
  err.status = status;
  return err;
}

/** HTTP status of a failed API request, or null for network and other errors. */
export function getErrorStatus(error: unknown): number | null {
  const parsed = z.object({ status: z.number() }).safeParse(error);
  return parsed.success ? parsed.data.status : null;
}

async function parseErrorResponse(res: Response): Promise<string> {
  try {
    const raw = await res.json();
    const parsed = apiErrorSchema.safeParse(raw);
    if (parsed.success) {
      return parsed.data.error;
    }
  } catch {
    // Non-JSON error response
  }
  return `Request failed with status ${res.status}`;
}

async function buildAuthHeaders(): Promise<Record<string, string>> {
  const bearerToken = await getNeonAuthBearerToken();
  return bearerToken ? { Authorization: `Bearer ${bearerToken}` } : {};
}

/** Downloads a file that the API itself serves. */
export async function httpDownload(
  path: string,
  signal?: AbortSignal
): Promise<Blob> {
  const response = await fetch(path, {
    credentials: 'include',
    headers: await buildAuthHeaders(),
    signal,
  });
  if (!response.ok) {
    throw createApiError(response.status, await parseErrorResponse(response));
  }
  return response.blob();
}

export interface HttpRequestOptions<TResponse> {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: object | FormData;
  schema: z.ZodType<TResponse>;
  signal?: AbortSignal;
}

export async function httpRequest<TResponse>(
  path: string,
  options: HttpRequestOptions<TResponse>
): Promise<TResponse> {
  const { method = 'GET', body, schema, signal } = options;
  const isFormData = body instanceof FormData;

  const headers: Record<string, string> = {
    ...buildSessionKeyHeaders(),
    ...(await buildAuthHeaders()),
  };

  if (!isFormData && body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const response = await fetch(path, {
    method,
    credentials: 'include',
    headers,
    body: isFormData
      ? body
      : body !== undefined
        ? JSON.stringify(body)
        : undefined,
    signal,
  });

  if (!response.ok) {
    const message = await parseErrorResponse(response);
    throw createApiError(response.status, message);
  }

  const json = await response.json();
  return schema.parse(json);
}
