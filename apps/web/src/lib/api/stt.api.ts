import {
  sttResponseSchema,
  sttTokenResponseSchema,
  type SttResponse,
  type SttTokenResponse,
} from '@verilens/shared';
import { httpRequest } from './http';

export async function requestDeepgramStreamingToken(): Promise<SttTokenResponse> {
  return httpRequest('/api/stt/token', {
    method: 'POST',
    schema: sttTokenResponseSchema,
  });
}

export async function transcribeAudioClip(audioBlob: Blob): Promise<SttResponse> {
  const formData = new FormData();
  formData.append('audio', audioBlob, 'recording.webm');
  return httpRequest('/api/stt/transcribe', {
    method: 'POST',
    body: formData,
    schema: sttResponseSchema,
  });
}
