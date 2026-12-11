'use client';

import { useCallback, useRef, useState } from 'react';
import { transcribeAudioClip } from '@/lib/api/stt.api';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  0?: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface BrowserSpeechRecognition {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

interface WindowWithSpeech extends Window {
  SpeechRecognition?: new () => BrowserSpeechRecognition;
  webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
}

export interface UseVoiceInputOptions {
  hasDeepgramKey: boolean;
  onTranscript: (text: string) => void;
  onError: (message: string) => void;
}

export function useVoiceInput({
  hasDeepgramKey,
  onTranscript,
  onError,
}: UseVoiceInputOptions) {
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const speechRef = useRef<BrowserSpeechRecognition | null>(null);

  const stopRecording = useCallback(() => {
    if (
      mediaRecorderRef.current &&
      mediaRecorderRef.current.state !== 'inactive'
    ) {
      mediaRecorderRef.current.stop();
    }
    if (speechRef.current) {
      speechRef.current.stop();
      speechRef.current = null;
    }
    setIsRecording(false);
  }, []);

  const startRecording = useCallback(async () => {
    if (isRecording || isTranscribing) {
      stopRecording();
      return;
    }

    // Primary: Server-proxied Deepgram nova-3 STT
    if (hasDeepgramKey && typeof navigator !== 'undefined' && navigator.mediaDevices) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const recorder = new MediaRecorder(stream, {
          mimeType: MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
            ? 'audio/webm;codecs=opus'
            : 'audio/webm',
        });

        chunksRef.current = [];
        recorder.ondataavailable = (event) => {
          if (event.data.size > 0) {
            chunksRef.current.push(event.data);
          }
        };

        recorder.onstop = async () => {
          stream.getTracks().forEach((track) => track.stop());
          const blob = new Blob(chunksRef.current, { type: 'audio/webm' });
          if (blob.size === 0) return;

          setIsTranscribing(true);
          try {
            const res = await transcribeAudioClip(blob);
            if (res.transcript.trim().length > 0) {
              onTranscript(res.transcript.trim());
            } else {
              onError('No speech detected in recording.');
            }
          } catch (err) {
            onError(
              err instanceof Error ? err.message : 'Deepgram transcription failed'
            );
          } finally {
            setIsTranscribing(false);
          }
        };

        mediaRecorderRef.current = recorder;
        recorder.start();
        setIsRecording(true);
        return;
      } catch (err) {
        onError(
          err instanceof Error
            ? `Microphone access failed: ${err.message}`
            : 'Microphone permission denied'
        );
        return;
      }
    }

    // Graceful zero-key fallback: Browser Web Speech API
    const speechWindow = window as WindowWithSpeech;
    const SpeechCtor =
      speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition;

    if (!SpeechCtor) {
      onError(
        'Voice input requires a Deepgram API key (free $200 credit) in API Key Vault or a browser supporting Web Speech.'
      );
      return;
    }

    const recognition = new SpeechCtor();
    recognition.lang = 'en-US';
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;

    recognition.onresult = (event) => {
      const parts: string[] = [];
      for (let i = 0; i < event.results.length; i++) {
        const alt = event.results[i]?.[0]?.transcript;
        if (alt) parts.push(alt);
      }
      const transcript = parts.join(' ').trim();
      if (transcript.length > 0) {
        onTranscript(transcript);
      }
    };

    recognition.onerror = (event) => {
      onError(`Voice input error: ${event.error}`);
      setIsRecording(false);
    };

    recognition.onend = () => {
      setIsRecording(false);
      speechRef.current = null;
    };

    speechRef.current = recognition;
    recognition.start();
    setIsRecording(true);
  }, [hasDeepgramKey, isRecording, isTranscribing, onError, onTranscript, stopRecording]);

  return {
    isRecording,
    isTranscribing,
    toggleRecording: startRecording,
    stopRecording,
  };
}
