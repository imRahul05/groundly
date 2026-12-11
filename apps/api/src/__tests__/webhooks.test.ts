import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { LLM_PROVIDERS } from '@verilens/shared';
import { isPublicHttpsUrl } from '../config/env.js';
import { parseLlamaWebhookPayload } from '../routes/webhooks.js';
import {
  shouldUseLlamaParseWebhook,
  signLlamaWebhookToken,
  verifyLlamaCloudSignature,
  verifyLlamaWebhookToken,
} from '../services/webhook-auth.js';

describe('LlamaParse Webhook Security & Routing', () => {
  describe('verifyLlamaCloudSignature', () => {
    it('accepts valid sha256 HMAC signatures and rejects tampered payloads or wrong secrets', () => {
      const secret = 'test-webhook-signing-secret-123456';
      const rawBody = Buffer.from(
        JSON.stringify({
          event_type: 'parse.success',
          data: { job_id: 'pjb_abc123' },
        }),
        'utf8'
      );
      const validSig =
        'sha256=' +
        crypto.createHmac('sha256', secret).update(rawBody).digest('hex');

      expect(verifyLlamaCloudSignature(rawBody, validSig, secret)).toBe(true);
      expect(
        verifyLlamaCloudSignature(
          Buffer.from('{"event_type":"parse.success","data":{"job_id":"pjb_tampered"}}'),
          validSig,
          secret
        )
      ).toBe(false);
      expect(
        verifyLlamaCloudSignature(rawBody, validSig, 'wrong-secret')
      ).toBe(false);
      expect(verifyLlamaCloudSignature(rawBody, undefined, secret)).toBe(false);
      expect(verifyLlamaCloudSignature(rawBody, 'invalid-header', secret)).toBe(
        false
      );
    });
  });

  describe('signLlamaWebhookToken / verifyLlamaWebhookToken', () => {
    const sampleParams = {
      userId: '11111111-1111-4111-8111-111111111111',
      documentId: '22222222-2222-4222-8222-222222222222',
      versionId: '33333333-3333-4333-8333-333333333333',
      ext: '.pdf' as const,
      mimeType: 'application/pdf',
      preferredEmbeddingProvider: LLM_PROVIDERS.GOOGLE,
    };

    it('round-trips tenant correlation claims and rejects tampered or expired tokens', () => {
      const now = 1_700_000_000_000;
      const token = signLlamaWebhookToken({ ...sampleParams, nowMs: now });

      const verified = verifyLlamaWebhookToken(token, now + 60_000);
      expect(verified).not.toBeNull();
      expect(verified?.userId).toBe(sampleParams.userId);
      expect(verified?.documentId).toBe(sampleParams.documentId);
      expect(verified?.versionId).toBe(sampleParams.versionId);
      expect(verified?.ext).toBe('.pdf');
      expect(verified?.preferredEmbeddingProvider).toBe(LLM_PROVIDERS.GOOGLE);

      // Expired after 30 minutes
      expect(verifyLlamaWebhookToken(token, now + 31 * 60 * 1000)).toBeNull();

      // Tampered signature
      const tampered = `${token.slice(0, -2)}00`;
      expect(verifyLlamaWebhookToken(tampered, now + 1000)).toBeNull();
    });
  });

  describe('isPublicHttpsUrl & shouldUseLlamaParseWebhook', () => {
    it('only allows public HTTPS endpoints and rejects localhost / private hosts', () => {
      expect(isPublicHttpsUrl('https://verilens-api-mu.vercel.app')).toBe(true);
      expect(isPublicHttpsUrl('http://verilens-api-mu.vercel.app')).toBe(false);
      expect(isPublicHttpsUrl('http://localhost:3001')).toBe(false);
      expect(isPublicHttpsUrl('https://localhost:3001')).toBe(false);
      expect(isPublicHttpsUrl('https://127.0.0.1:4000')).toBe(false);
      expect(isPublicHttpsUrl('')).toBe(false);
    });

    it('uses webhooks on Vercel prod for Vault/Demo keys and falls back to polling on localhost or session keys', () => {
      expect(
        shouldUseLlamaParseWebhook({
          ext: '.pdf',
          webhookUrl: 'https://verilens-api-mu.vercel.app/api/webhooks/llamaparse',
          llamaKeySource: 'demo',
          hasSessionOverrides: false,
        })
      ).toBe(true);

      expect(
        shouldUseLlamaParseWebhook({
          ext: '.docx',
          webhookUrl: 'https://verilens-api-mu.vercel.app/api/webhooks/llamaparse',
          llamaKeySource: 'vault',
          hasSessionOverrides: false,
        })
      ).toBe(true);

      // Localhost -> polling fallback
      expect(
        shouldUseLlamaParseWebhook({
          ext: '.pdf',
          webhookUrl: null,
          llamaKeySource: 'demo',
          hasSessionOverrides: false,
        })
      ).toBe(false);

      // Session-only BYOK key -> polling fallback
      expect(
        shouldUseLlamaParseWebhook({
          ext: '.pdf',
          webhookUrl: 'https://verilens-api-mu.vercel.app/api/webhooks/llamaparse',
          llamaKeySource: 'demo',
          hasSessionOverrides: true,
        })
      ).toBe(false);

      // Plain text formats never need LlamaParse
      expect(
        shouldUseLlamaParseWebhook({
          ext: '.md',
          webhookUrl: 'https://verilens-api-mu.vercel.app/api/webhooks/llamaparse',
          llamaKeySource: 'demo',
          hasSessionOverrides: false,
        })
      ).toBe(false);
    });
  });

  describe('parseLlamaWebhookPayload', () => {
    it('extracts eventType and jobId from both JSON object and string-encoded payloads', () => {
      const jsonObj = Buffer.from(
        JSON.stringify({
          event_id: 'evt_1',
          event_type: 'parse.success',
          data: { job_id: 'pjb_999' },
        }),
        'utf8'
      );
      expect(parseLlamaWebhookPayload(jsonObj)).toEqual({
        eventType: 'parse.success',
        jobId: 'pjb_999',
      });

      const stringEncoded = Buffer.from(
        JSON.stringify(
          JSON.stringify({
            event_type: 'parse.error',
            data: { job_id: 'pjb_err_1' },
          })
        ),
        'utf8'
      );
      expect(parseLlamaWebhookPayload(stringEncoded)).toEqual({
        eventType: 'parse.error',
        jobId: 'pjb_err_1',
      });

      const missingJob = Buffer.from(
        JSON.stringify({ event_type: 'parse.success', data: {} }),
        'utf8'
      );
      expect(parseLlamaWebhookPayload(missingJob)).toBeNull();
    });
  });
});
