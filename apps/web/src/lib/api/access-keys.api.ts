import { z } from 'zod';
import { httpRequest } from './http';

export const ACCESS_KEY_SCOPES = ['read', 'ask'] as const;
export type AccessKeyScope = (typeof ACCESS_KEY_SCOPES)[number];

const accessKeySchema = z.object({
  id: z.string(),
  name: z.string(),
  keyPrefix: z.string(),
  scopes: z.array(z.enum(ACCESS_KEY_SCOPES)),
  documentIds: z.array(z.string()).nullable(),
  lastUsedAt: z.string().nullable(),
  createdAt: z.string(),
});
export type AccessKey = z.infer<typeof accessKeySchema>;

const accessKeyListSchema = z.object({
  keys: z.array(accessKeySchema),
  endpoints: z.object({
    api: z.string().nullable(),
    mcp: z.string().nullable(),
    mcpOAuth: z.boolean(),
  }),
});
export type AccessKeyList = z.infer<typeof accessKeyListSchema>;

const createdAccessKeySchema = z.object({
  key: z.string(),
  accessKey: accessKeySchema,
});
export type CreatedAccessKey = z.infer<typeof createdAccessKeySchema>;

export interface CreateAccessKeyInput {
  name: string;
  scopes: AccessKeyScope[];
  /** Null for every document. */
  documentIds: string[] | null;
}

export async function fetchAccessKeys(): Promise<AccessKeyList> {
  return httpRequest('/api/access-keys', { schema: accessKeyListSchema });
}

export async function createAccessKey(input: CreateAccessKeyInput): Promise<CreatedAccessKey> {
  return httpRequest('/api/access-keys', {
    method: 'POST',
    body: input,
    schema: createdAccessKeySchema,
  });
}

export async function revokeAccessKey(id: string): Promise<void> {
  await httpRequest(`/api/access-keys/${encodeURIComponent(id)}`, {
    method: 'DELETE',
    schema: z.object({ id: z.string(), revoked: z.boolean() }),
  });
}
