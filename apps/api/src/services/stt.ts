import { z } from 'zod';
import {
  KEY_PROVIDERS,
  STT_MODEL_IDS,
  type SttTokenResponse,
} from '@groundly/shared';
import { UserFacingError } from '../lib/errors.js';
import {
  DEMO_DAILY_METRICS,
  consumeDemoDailyAllowance,
} from './demo-quota.js';
import {
  resolveProviderKey,
  type SessionKeyOverrides,
} from './vault.js';

const deepgramGrantSchema = z.object({
  access_token: z.string().min(1),
  expires_in: z.number().int().positive().optional(),
});

const deepgramResponseSchema = z.object({
  metadata: z
    .object({
      duration: z.number().optional(),
    })
    .optional(),
  results: z
    .object({
      channels: z
        .array(
          z.object({
            alternatives: z.array(
              z.object({
                transcript: z.string(),
              })
            ),
          })
        )
        .optional(),
    })
    .optional(),
});

export interface TranscriptionResult {
  transcript: string;
  durationSeconds?: number;
}

export async function transcribeWithDeepgram(
  userId: string,
  audioBuffer: Buffer,
  mimeType: string,
  sessionOverrides?: SessionKeyOverrides
): Promise<TranscriptionResult> {
  const resolved = await resolveProviderKey(
    userId,
    KEY_PROVIDERS.DEEPGRAM,
    sessionOverrides
  );

  if (!resolved) {
    throw new UserFacingError(
      'No Deepgram API key configured. Add a Deepgram key in the API Key Vault or use browser voice dictation.'
    );
  }

  if (audioBuffer.length < 1000) {
    return { transcript: '' };
  }
  if (resolved.source === 'demo') {
    await consumeDemoDailyAllowance(userId, DEMO_DAILY_METRICS.VOICE);
  }

  const baseMimeType = mimeType.split(';')[0]?.trim() || 'audio/webm';
  const endpoint = `https://api.deepgram.com/v1/listen?model=${STT_MODEL_IDS.DEEPGRAM}&smart_format=true&punctuate=true`;

  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      Authorization: `Token ${resolved.apiKey}`,
      'Content-Type': baseMimeType,
    },
    body: new Uint8Array(audioBuffer),
  });

  if (!response.ok) {
    const errorBody = await response.text();
    console.warn(
      `[stt] Deepgram returned ${response.status}: ${errorBody.slice(0, 200)}`
    );
    throw new UserFacingError(
      response.status === 401 || response.status === 403
        ? 'Deepgram rejected the API key. Check it in API Keys.'
        : 'Speech transcription failed. Please try again.',
      502
    );
  }

  const parsed = deepgramResponseSchema.parse(await response.json());
  const transcript =
    parsed.results?.channels?.[0]?.alternatives?.[0]?.transcript?.trim() ?? '';

  return {
    transcript,
    durationSeconds: parsed.metadata?.duration,
  };
}

/**
 * Attempts to mint a 30-second short-lived Deepgram JWT via `/v1/auth/grant`
 * for direct browser-to-Deepgram WebSocket streaming without ever exposing the
 * master API key. Falls back gracefully to `'batch'` mode when the configured
 * key lacks `auth:grant` scope (e.g., standard Member keys).
 */
export async function mintDeepgramStreamingToken(
  userId: string,
  sessionOverrides?: SessionKeyOverrides
): Promise<SttTokenResponse> {
  const resolved = await resolveProviderKey(
    userId,
    KEY_PROVIDERS.DEEPGRAM,
    sessionOverrides
  );

  if (!resolved) {
    throw new UserFacingError(
      'No Deepgram API key configured. Add a Deepgram key in the API Key Vault or use browser voice dictation.'
    );
  }

  if (resolved.source === 'demo') {
    await consumeDemoDailyAllowance(userId, DEMO_DAILY_METRICS.VOICE);
  }

  try {
    const response = await fetch('https://api.deepgram.com/v1/auth/grant', {
      method: 'POST',
      headers: {
        Authorization: `Token ${resolved.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ ttl_seconds: 30 }),
    });

    if (response.ok) {
      const parsed = deepgramGrantSchema.safeParse(await response.json());
      if (parsed.success) {
        return {
          mode: 'streaming',
          token: parsed.data.access_token,
          expiresIn: parsed.data.expires_in ?? 30,
          model: STT_MODEL_IDS.DEEPGRAM,
        };
      }
    }
  } catch {
    // Fall back to low-bitrate batch refinement mode
  }

  return {
    mode: 'batch',
    model: STT_MODEL_IDS.DEEPGRAM,
  };
}
