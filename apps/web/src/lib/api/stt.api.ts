import { sttResponseSchema, type SttResponse } from '@verilens/shared';
import { httpRequest } from './http';

export async function transcribeAudioClip(audioBlob: Blob): Promise<SttResponse> {
  const formData = new FormData();
  formData.append('audio', audioBlob, 'recording.webm');
  return httpRequest('/api/stt/transcribe', {
    method: 'POST',
    body: formData,
    schema: sttResponseSchema,
  });
}
