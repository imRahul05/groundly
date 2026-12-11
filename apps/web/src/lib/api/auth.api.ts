import { z } from 'zod';
import {
  authUserSchema,
  type AuthUser,
  type LoginInput,
  type RegisterInput,
} from '@verilens/shared';
import { httpRequest } from './http';

const userEnvelopeSchema = z.object({
  user: authUserSchema,
});

const okSchema = z.object({ ok: z.boolean() });
const deletedSchema = z.object({ deleted: z.boolean() });

export async function fetchCurrentUser(): Promise<AuthUser | null> {
  try {
    const data = await httpRequest('/api/auth/me', {
      schema: userEnvelopeSchema,
    });
    return data.user;
  } catch (err) {
    const status = (err as { status?: number }).status;
    if (status === 401) {
      return null;
    }
    throw err;
  }
}

export async function registerUser(input: RegisterInput): Promise<AuthUser> {
  const data = await httpRequest('/api/auth/register', {
    method: 'POST',
    body: input,
    schema: userEnvelopeSchema,
  });
  return data.user;
}

export async function loginUser(input: LoginInput): Promise<AuthUser> {
  const data = await httpRequest('/api/auth/login', {
    method: 'POST',
    body: input,
    schema: userEnvelopeSchema,
  });
  return data.user;
}

export async function logoutUser(): Promise<void> {
  await httpRequest('/api/auth/logout', {
    method: 'POST',
    schema: okSchema,
  });
}

export async function deleteAccount(): Promise<void> {
  await httpRequest('/api/auth/account', {
    method: 'DELETE',
    schema: deletedSchema,
  });
}
