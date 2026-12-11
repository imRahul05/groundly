import {
  sttResponseSchema,
  sttTokenResponseSchema,
  type SttResponse,
  type SttTokenResponse,
} from '@groundly/shared';
import { httpRequest } from './http';

export async function requestDeepgramStreamingToken(): Promise<SttTokenResponse> {
  return httpRequest('/api/stt/token', {
    method: 'POST',
    schema: sttTokenResponseSchema,
  });
}

export async function transcribeAudioClip(audioBlob: Blob): Promise<SttResponse> {
  const baseMime = audioBlob.type.split(';')[0]?.trim() || 'audio/webm';
  const ext = baseMime.includes('mp4')
    ? 'mp4'
    : baseMime.includes('ogg')
      ? 'ogg'
      : 'webm';
  const cleanBlob = new Blob([audioBlob], { type: baseMime });

  const formData = new FormData();
  formData.append('audio', cleanBlob, `recording.${ext}`);
  return httpRequest('/api/stt/transcribe', {
    method: 'POST',
    body: formData,
    schema: sttResponseSchema,
  });
}
