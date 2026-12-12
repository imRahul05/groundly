import express, { Router, type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import { getLlamaParseWebhookSecret } from '../config/env.js';
import { handleLlamaParseWebhookEvent } from '../services/ingestion.js';
import {
  verifyLlamaCloudSignature,
  verifyLlamaWebhookToken,
} from '../services/webhook-auth.js';

export const webhooksRouter = Router();

const llamaWebhookBodySchema = z
  .object({
    event_id: z.string().optional(),
    event_type: z.string().min(1),
    timestamp: z.string().optional(),
    job_id: z.string().min(1).optional(),
    data: z
      .object({
        job_id: z.string().min(1).optional(),
        id: z.string().min(1).optional(),
        job: z
          .object({
            id: z.string().min(1).optional(),
          })
          .passthrough()
          .optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

export function parseLlamaWebhookPayload(
  rawBody: Buffer
): { eventType: string; jobId: string } | null {
  try {
    const text = rawBody.toString('utf8');
    const firstPass: object | string | number | boolean | null = JSON.parse(text);
    const jsonObj =
      typeof firstPass === 'string' ? JSON.parse(firstPass) : firstPass;
    const parsed = llamaWebhookBodySchema.safeParse(jsonObj);
    if (!parsed.success) {
      return null;
    }

    const jobId =
      parsed.data.data?.job_id ??
      parsed.data.data?.id ??
      parsed.data.data?.job?.id ??
      parsed.data.job_id;

    if (!jobId) {
      return null;
    }

    return {
      eventType: parsed.data.event_type,
      jobId,
    };
  } catch {
    return null;
  }
}

webhooksRouter.post(
  '/llamaparse',
  express.raw({ type: '*/*', limit: '2mb' }),
  async (req: Request, res: Response, next: NextFunction) => {
    try {
      const rawBody = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      const signatureHeader = req.header('lc-signature');
      // Jobs started before the rename still send the legacy header name.
      const tokenHeader =
        req.header('x-groundly-webhook-token') ??
        req.header('x-verilens-webhook-token');

      const isSignatureValid = verifyLlamaCloudSignature(
        rawBody,
        signatureHeader,
        getLlamaParseWebhookSecret()
      );
      if (!isSignatureValid) {
        console.warn('[webhook:llamaparse] rejected: invalid LC-Signature');
        res.status(401).json({ error: 'Invalid webhook signature.' });
        return;
      }

      const token = verifyLlamaWebhookToken(tokenHeader);
      if (!token) {
        console.warn('[webhook:llamaparse] rejected: invalid or expired webhook token');
        res.status(401).json({ error: 'Invalid or expired webhook token.' });
        return;
      }

      const payload = parseLlamaWebhookPayload(rawBody);
      if (!payload) {
        console.warn('[webhook:llamaparse] rejected: malformed payload');
        res.status(400).json({ error: 'Malformed LlamaParse webhook payload.' });
        return;
      }

      const outcome = await handleLlamaParseWebhookEvent({
        token,
        jobId: payload.jobId,
        eventType: payload.eventType,
      });

      console.info(
        `[webhook:llamaparse] event=${payload.eventType} job=${payload.jobId} version=${token.versionId} outcome=${outcome.status}`
      );
      res.status(200).json({ ok: true, status: outcome.status });
    } catch (err) {
      next(err);
    }
  }
);
