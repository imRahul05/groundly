import { z } from 'zod';
import {
  keyStatusResponseSchema,
  testKeyResponseSchema,
  type KeyProvider,
  type KeyStatusResponse,
  type TestKeyResponse,
  type UpsertKeyInput,
} from '@verilens/shared';
import { httpRequest } from './http';

const upsertResponseSchema = z.object({
  provider: z.string(),
  keyHint: z.string(),
  updatedAt: z.string(),
});

const deleteKeyResponseSchema = z.object({
  provider: z.string(),
  deleted: z.boolean(),
});

export async function fetchKeyStatuses(): Promise<KeyStatusResponse> {
  return httpRequest('/api/keys', {
    schema: keyStatusResponseSchema,
  });
}

export async function saveUserKey(
  input: UpsertKeyInput
): Promise<{ provider: string; keyHint: string; updatedAt: string }> {
  return httpRequest('/api/keys', {
    method: 'PUT',
    body: input,
    schema: upsertResponseSchema,
  });
}

export async function removeUserKey(provider: KeyProvider): Promise<boolean> {
  const res = await httpRequest(`/api/keys/${provider}`, {
    method: 'DELETE',
    schema: deleteKeyResponseSchema,
  });
  return res.deleted;
}

export async function testUserKey(params: {
  provider: KeyProvider;
  apiKey?: string;
}): Promise<TestKeyResponse> {
  return httpRequest('/api/keys/test', {
    method: 'POST',
    body: params,
    schema: testKeyResponseSchema,
  });
}
