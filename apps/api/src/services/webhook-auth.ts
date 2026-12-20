import crypto from 'node:crypto';
import { z } from 'zod';
import { LLM_PROVIDERS, type LlmProvider } from '@groundly/shared';
import { env } from '../config/env.js';
import type { ResolvedKey } from './vault.js';

const WEBHOOK_TOKEN_TTL_MS = 30 * 60 * 1000;

const webhookTokenPayloadSchema = z.object({
  userId: z.string().uuid(),
  documentId: z.string().uuid(),
  versionId: z.string().uuid(),
  ext: z.enum(['.pdf', '.docx']),
  mimeType: z.string().min(1).max(160),
  preferredEmbeddingProvider: z
    .enum([LLM_PROVIDERS.GOOGLE, LLM_PROVIDERS.OPENAI])
    .nullable(),
  exp: z.number().int().positive(),
});

export interface LlamaWebhookTokenPayload {
  userId: string;
  documentId: string;
  versionId: string;
  ext: '.pdf' | '.docx';
  mimeType: string;
  preferredEmbeddingProvider: LlmProvider | null;
  exp: number;
}

function getWebhookTokenSigningKey(): Buffer {
  return crypto
    .createHmac('sha256', env.KEY_ENCRYPTION_SECRET)
    // Fixed derivation label (pre-rename); changing it would invalidate
    // webhook tokens for parse jobs that are still in flight.
    .update('verilens:llamaparse-webhook-token-key')
    .digest();
}

function timingSafeHexEqual(expectedHex: string, actualHex: string): boolean {
  const normalizedExpected = expectedHex.trim().toLowerCase();
  const normalizedActual = actualHex.trim().toLowerCase();
  if (
    normalizedExpected.length === 0 ||
    normalizedExpected.length !== normalizedActual.length ||
    !/^[0-9a-f]+$/.test(normalizedActual)
  ) {
    return false;
  }
  const expectedBuf = Buffer.from(normalizedExpected, 'hex');
  const actualBuf = Buffer.from(normalizedActual, 'hex');
  if (expectedBuf.length !== actualBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}

/**
 * Verifies LlamaCloud's `LC-Signature: sha256=<hex>` HMAC-SHA256 header
 * over the exact raw request body bytes.
 */
export function verifyLlamaCloudSignature(
  rawBody: Buffer,
  signatureHeader: string | undefined,
  signingSecret: string
): boolean {
  if (!signatureHeader || !signingSecret || rawBody.length === 0) {
    return false;
  }
  const trimmed = signatureHeader.trim();
  const prefix = 'sha256=';
  if (!trimmed.toLowerCase().startsWith(prefix)) {
    return false;
  }
  const providedHex = trimmed.slice(prefix.length);
  const expectedHex = crypto
    .createHmac('sha256', signingSecret)
    .update(rawBody)
    .digest('hex');

  return timingSafeHexEqual(expectedHex, providedHex);
}

/**
 * Creates a compact HMAC-signed correlation token sent in LlamaCloud's
 * `webhook_headers` so webhook deliveries bind strictly to one tenant + version
 * without bypassing PostgreSQL Row-Level Security.
 */
export function signLlamaWebhookToken(params: {
  userId: string;
  documentId: string;
  versionId: string;
  ext: '.pdf' | '.docx';
  mimeType: string;
  preferredEmbeddingProvider: LlmProvider | null;
  nowMs?: number;
}): string {
  const payload: LlamaWebhookTokenPayload = {
    userId: params.userId,
    documentId: params.documentId,
    versionId: params.versionId,
    ext: params.ext,
    mimeType: params.mimeType,
    preferredEmbeddingProvider: params.preferredEmbeddingProvider,
    exp: (params.nowMs ?? Date.now()) + WEBHOOK_TOKEN_TTL_MS,
  };

  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf8').toString(
    'base64url'
  );
  const signatureHex = crypto
    .createHmac('sha256', getWebhookTokenSigningKey())
    .update(encodedPayload)
    .digest('hex');

  return `${encodedPayload}.${signatureHex}`;
}

export function verifyLlamaWebhookToken(
  token: string | undefined,
  nowMs: number = Date.now()
): LlamaWebhookTokenPayload | null {
  if (!token) {
    return null;
  }
  const parts = token.trim().split('.');
  if (parts.length !== 2) {
    return null;
  }
  const [encodedPayload, providedHex] = parts;
  if (!encodedPayload || !providedHex) {
    return null;
  }

  const expectedHex = crypto
    .createHmac('sha256', getWebhookTokenSigningKey())
    .update(encodedPayload)
    .digest('hex');

  if (!timingSafeHexEqual(expectedHex, providedHex)) {
    return null;
  }

  try {
    const decodedJson = Buffer.from(encodedPayload, 'base64url').toString('utf8');
    const parsed = webhookTokenPayloadSchema.safeParse(JSON.parse(decodedJson));
    if (!parsed.success) {
      return null;
    }
    if (parsed.data.exp < nowMs) {
      return null;
    }
    return {
      userId: parsed.data.userId,
      documentId: parsed.data.documentId,
      versionId: parsed.data.versionId,
      ext: parsed.data.ext,
      mimeType: parsed.data.mimeType,
      preferredEmbeddingProvider: parsed.data.preferredEmbeddingProvider,
      exp: parsed.data.exp,
    };
  } catch {
    return null;
  }
}

export function shouldUseLlamaParseWebhook(params: {
  ext: string;
  webhookUrl: string | null;
  llamaKeySource: ResolvedKey['source'] | null;
  hasSessionOverrides: boolean;
}): boolean {
  const { ext, webhookUrl, llamaKeySource, hasSessionOverrides } = params;
  if (ext !== '.pdf' && ext !== '.docx') {
    return false;
  }
  if (!webhookUrl) {
    return false;
  }
  if (llamaKeySource !== 'vault' && llamaKeySource !== 'demo') {
    return false;
  }
  // Ephemeral session-only keys live only in Request #1 headers and are never stored in DB
  if (hasSessionOverrides) {
    return false;
  }
  return true;
}
