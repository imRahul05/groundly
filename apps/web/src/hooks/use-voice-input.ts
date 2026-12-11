'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { z } from 'zod';
import {
  requestDeepgramStreamingToken,
  transcribeAudioClip,
} from '@/lib/api/stt.api';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal?: boolean;
  0?: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex?: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface BrowserSpeechRecognition {
  lang: string;
  continuous: boolean;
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
  webkitAudioContext?: typeof AudioContext;
}

const deepgramLiveMessageSchema = z.object({
  type: z.string().optional(),
  is_final: z.boolean().optional(),
  speech_final: z.boolean().optional(),
  channel: z
    .object({
      alternatives: z.array(
        z.object({
          transcript: z.string(),
        })
      ),
    })
    .optional(),
});

export type VoiceMode = 'deepgram-live' | 'hybrid-live' | 'browser-live' | null;

export interface UseVoiceInputOptions {
  hasDeepgramKey: boolean;
  getCurrentInput: () => string;
  onLiveInputChange: (nextFullInput: string) => void;
  onFinalTranscript?: (transcript: string) => void;
  onError: (message: string) => void;
}

const WAVEFORM_BAR_COUNT = 12;
const IDLE_WAVEFORM: number[] = Array.from(
  { length: WAVEFORM_BAR_COUNT },
  () => 0.16
);
const LOW_BITRATE_OPUS_BPS = 24_000;

function joinDictation(base: string, dictated: string): string {
  const cleanDictated = dictated.trim();
  if (!cleanDictated) {
    return base;
  }
  const cleanBase = base.trimEnd();
  return cleanBase.length > 0 ? `${cleanBase} ${cleanDictated}` : cleanDictated;
}

function getPreferredAudioMimeType(): string {
  if (typeof MediaRecorder === 'undefined') {
    return 'audio/webm';
  }
  if (MediaRecorder.isTypeSupported('audio/webm;codecs=opus')) {
    return 'audio/webm;codecs=opus';
  }
  if (MediaRecorder.isTypeSupported('audio/webm')) {
    return 'audio/webm';
  }
  if (MediaRecorder.isTypeSupported('audio/mp4')) {
    return 'audio/mp4';
  }
  return '';
}

export function useVoiceInput({
  hasDeepgramKey,
  getCurrentInput,
  onLiveInputChange,
  onFinalTranscript,
  onError,
}: UseVoiceInputOptions) {
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [voiceMode, setVoiceMode] = useState<VoiceMode>(null);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [audioLevels, setAudioLevels] = useState<number[]>(IDLE_WAVEFORM);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const socketRef = useRef<WebSocket | null>(null);
  const speechRef = useRef<BrowserSpeechRecognition | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafIdRef = useRef<number | null>(null);
  const timerIdRef = useRef<number | null>(null);

  // Track the exact input state when dictation began so live interim words and
  // Deepgram Nova-3 refinement never overwrite text the user typed beforehand
  // or already submitted.
  const baseTextRef = useRef('');
  const lastLiveFullTextRef = useRef('');
  const committedTranscriptRef = useRef('');
  const streamingAvailableRef = useRef<boolean | null>(null);
  const isStoppingRef = useRef(false);

  const stopAudioMeter = useCallback(() => {
    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => undefined);
      audioCtxRef.current = null;
    }
    setAudioLevels(IDLE_WAVEFORM);
  }, []);

  const stopTimer = useCallback(() => {
    if (timerIdRef.current !== null) {
      window.clearInterval(timerIdRef.current);
      timerIdRef.current = null;
    }
    setElapsedSeconds(0);
  }, []);

  const startTimer = useCallback(() => {
    stopTimer();
    const startedAt = Date.now();
    timerIdRef.current = window.setInterval(() => {
      setElapsedSeconds(Math.floor((Date.now() - startedAt) / 1000));
    }, 500);
  }, [stopTimer]);

  const startAudioMeter = useCallback(
    (stream: MediaStream) => {
      stopAudioMeter();
      try {
        const win = window as WindowWithSpeech;
        const AudioCtx = window.AudioContext ?? win.webkitAudioContext;
        if (!AudioCtx) return;

        const ctx = new AudioCtx();
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 64;
        analyser.smoothingTimeConstant = 0.72;
        source.connect(analyser);
        audioCtxRef.current = ctx;

        const freqData = new Uint8Array(analyser.frequencyBinCount);
        let lastFrameAt = 0;

        const sample = (timestamp: number) => {
          if (!audioCtxRef.current) return;
          if (timestamp - lastFrameAt >= 55) {
            lastFrameAt = timestamp;
            analyser.getByteFrequencyData(freqData);

            // Spread speech-band bins (indices 1..20) symmetrically across 12 bars
            const nextLevels: number[] = [];
            for (let i = 0; i < WAVEFORM_BAR_COUNT; i++) {
              const distFromCenter = Math.abs(
                i - (WAVEFORM_BAR_COUNT - 1) / 2
              );
              const binIdx = Math.min(
                freqData.length - 1,
                1 + Math.round(distFromCenter * 2.2) + (i % 3)
              );
              const raw = (freqData[binIdx] ?? 0) / 255;
              const shaped = Math.min(1, Math.max(0.16, Math.pow(raw, 0.72)));
              nextLevels.push(shaped);
            }
            setAudioLevels(nextLevels);
          }
          rafIdRef.current = requestAnimationFrame(sample);
        };

        rafIdRef.current = requestAnimationFrame(sample);
      } catch {
        // AudioContext unavailable; keep gentle fallback bars
      }
    },
    [stopAudioMeter]
  );

  const emitLiveDictation = useCallback(
    (dictatedText: string) => {
      const nextFull = joinDictation(baseTextRef.current, dictatedText);
      lastLiveFullTextRef.current = nextFull;
      onLiveInputChange(nextFull);
    },
    [onLiveInputChange]
  );

  const startBrowserLiveSpeech = useCallback(
    (isCompanionPreview: boolean): boolean => {
      const speechWindow = window as WindowWithSpeech;
      const SpeechCtor =
        speechWindow.SpeechRecognition ?? speechWindow.webkitSpeechRecognition;
      if (!SpeechCtor) {
        return false;
      }

      try {
        const recognition = new SpeechCtor();
        recognition.lang = 'en-US';
        recognition.continuous = true;
        recognition.interimResults = true;
        recognition.maxAlternatives = 1;

        recognition.onresult = (event) => {
          let finalized = '';
          let interim = '';
          for (let i = 0; i < event.results.length; i++) {
            const res = event.results[i];
            const text = res?.[0]?.transcript ?? '';
            if (!text) continue;
            if (res?.isFinal) {
              finalized += `${text} `;
            } else {
              interim += text;
            }
          }
          const combined = `${finalized}${interim}`.trim();
          committedTranscriptRef.current = finalized.trim();
          if (combined.length > 0) {
            emitLiveDictation(combined);
          }
        };

        recognition.onerror = (event) => {
          // If Web Speech is running purely as a live companion alongside Deepgram,
          // silently yield to Deepgram instead of surfacing browser mic conflicts.
          if (isCompanionPreview) {
            speechRef.current = null;
            return;
          }
          if (event.error !== 'aborted' && event.error !== 'no-speech') {
            onError(`Voice input error: ${event.error}`);
          }
          setIsRecording(false);
          setVoiceMode(null);
          stopTimer();
        };

        recognition.onend = () => {
          if (!isCompanionPreview) {
            setIsRecording(false);
            setVoiceMode(null);
            stopTimer();
            stopAudioMeter();
            streamRef.current?.getTracks().forEach((track) => track.stop());
            streamRef.current = null;
          }
          speechRef.current = null;
        };

        speechRef.current = recognition;
        recognition.start();
        return true;
      } catch {
        return false;
      }
    },
    [emitLiveDictation, onError, stopAudioMeter, stopTimer]
  );

  const stopRecording = useCallback(() => {
    isStoppingRef.current = true;

    if (speechRef.current) {
      try {
        speechRef.current.stop();
      } catch {
        // Ignore already-stopped recognition
      }
      speechRef.current = null;
    }

    if (
      mediaRecorderRef.current &&
      mediaRecorderRef.current.state !== 'inactive'
    ) {
      mediaRecorderRef.current.stop();
    } else if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }

    if (socketRef.current) {
      const ws = socketRef.current;
      if (ws.readyState === WebSocket.OPEN) {
        try {
          ws.send(JSON.stringify({ type: 'CloseStream' }));
        } catch {
          // Ignore send errors on closing socket
        }
      }
      ws.close();
      socketRef.current = null;
    }

    stopAudioMeter();
    stopTimer();
    setIsRecording(false);
    setVoiceMode(null);
  }, [stopAudioMeter, stopTimer]);

  useEffect(() => {
    return () => {
      stopRecording();
    };
  }, [stopRecording]);

  const startRecording = useCallback(async () => {
    if (isRecording) {
      stopRecording();
      return;
    }
    if (isTranscribing) {
      return;
    }

    isStoppingRef.current = false;
    baseTextRef.current = getCurrentInput();
    lastLiveFullTextRef.current = baseTextRef.current;
    committedTranscriptRef.current = '';

    // Path 1 & 2: Deepgram Nova-3 (Streaming WebSocket if token grant supported,
    // otherwise live instant Web Speech preview + compact 24kbps Opus Nova-3 refinement)
    if (
      hasDeepgramKey &&
      typeof navigator !== 'undefined' &&
      navigator.mediaDevices
    ) {
      try {
        // Request microphone and (if not already known to be batch-only) Deepgram streaming token in parallel
        const tokenPromise =
          streamingAvailableRef.current === false
            ? Promise.resolve(null)
            : requestDeepgramStreamingToken().catch(() => null);

        const [stream, tokenInfo] = await Promise.all([
          navigator.mediaDevices.getUserMedia({
            audio: {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
            },
          }),
          tokenPromise,
        ]);

        if (isStoppingRef.current) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        streamRef.current = stream;
        startAudioMeter(stream);
        startTimer();

        const mimeType = getPreferredAudioMimeType();
        const recorderOptions: MediaRecorderOptions = {
          ...(mimeType ? { mimeType } : {}),
          audioBitsPerSecond: LOW_BITRATE_OPUS_BPS,
        };

        // Tier 1: Direct Browser-to-Deepgram Nova-3 Real-Time WebSocket Streaming (<200ms latency)
        if (tokenInfo?.mode === 'streaming' && tokenInfo.token) {
          streamingAvailableRef.current = true;
          const wsUrl = `wss://api.deepgram.com/v1/listen?model=${encodeURIComponent(
            tokenInfo.model
          )}&smart_format=true&punctuate=true&interim_results=true&endpointing=300`;

          const ws = new WebSocket(wsUrl, ['bearer', tokenInfo.token]);
          socketRef.current = ws;

          const recorder = new MediaRecorder(stream, recorderOptions);
          mediaRecorderRef.current = recorder;

          ws.onopen = () => {
            if (recorder.state === 'inactive' && !isStoppingRef.current) {
              recorder.start(250);
            }
          };

          ws.onmessage = (event) => {
            if (typeof event.data !== 'string') return;
            try {
              const raw = JSON.parse(event.data);
              const parsed = deepgramLiveMessageSchema.safeParse(raw);
              if (!parsed.success) return;

              const altText =
                parsed.data.channel?.alternatives[0]?.transcript?.trim() ?? '';
              if (!altText) return;

              if (parsed.data.is_final) {
                committedTranscriptRef.current = committedTranscriptRef.current
                  ? `${committedTranscriptRef.current} ${altText}`
                  : altText;
                emitLiveDictation(committedTranscriptRef.current);
              } else {
                const liveText = committedTranscriptRef.current
                  ? `${committedTranscriptRef.current} ${altText}`
                  : altText;
                emitLiveDictation(liveText);
              }
            } catch {
              // Ignore non-transcript Deepgram control frames
            }
          };

          ws.onerror = () => {
            streamingAvailableRef.current = false;
          };

          recorder.ondataavailable = (event) => {
            if (
              event.data.size > 0 &&
              ws.readyState === WebSocket.OPEN
            ) {
              ws.send(event.data);
            }
          };

          recorder.onstop = () => {
            stream.getTracks().forEach((track) => track.stop());
            streamRef.current = null;
            mediaRecorderRef.current = null;
            if (committedTranscriptRef.current) {
              onFinalTranscript?.(committedTranscriptRef.current);
            }
          };

          setVoiceMode('deepgram-live');
          setIsRecording(true);
          return;
        }

        if (tokenInfo?.mode === 'batch') {
          streamingAvailableRef.current = false;
        }

        // Tier 2: Instant Live Browser Preview + Compact 24kbps Opus Deepgram Nova-3 Refinement
        const recorder = new MediaRecorder(stream, recorderOptions);
        chunksRef.current = [];

        recorder.ondataavailable = (event) => {
          if (event.data.size > 0) {
            chunksRef.current.push(event.data);
          }
        };

        recorder.onstop = async () => {
          stream.getTracks().forEach((track) => track.stop());
          streamRef.current = null;
          mediaRecorderRef.current = null;

          const blobType = mimeType || 'audio/webm';
          const blob = new Blob(chunksRef.current, { type: blobType });
          chunksRef.current = [];
          if (blob.size < 400) return;

          setIsTranscribing(true);
          try {
            const res = await transcribeAudioClip(blob);
            const refined = res.transcript.trim();
            if (refined.length > 0) {
              // Only replace the dictated span if the user hasn't already sent/cleared it
              const current = getCurrentInput();
              const untouched =
                current === lastLiveFullTextRef.current ||
                current === baseTextRef.current;
              if (untouched) {
                emitLiveDictation(refined);
              }
              onFinalTranscript?.(refined);
            } else if (!committedTranscriptRef.current) {
              onError('No speech detected in recording.');
            }
          } catch (err) {
            // If live browser preview already populated text, avoid disruptive errors
            if (!committedTranscriptRef.current) {
              onError(
                err instanceof Error
                  ? err.message
                  : 'Deepgram transcription failed'
              );
            }
          } finally {
            setIsTranscribing(false);
          }
        };

        mediaRecorderRef.current = recorder;
        recorder.start(250);
        startBrowserLiveSpeech(true);
        setVoiceMode('hybrid-live');
        setIsRecording(true);
        return;
      } catch (err) {
        stopAudioMeter();
        stopTimer();
        onError(
          err instanceof Error
            ? `Microphone access failed: ${err.message}`
            : 'Microphone permission denied'
        );
        return;
      }
    }

    // Tier 3: Zero-key Browser Live Speech Recognition + live mic waveform
    const started = startBrowserLiveSpeech(false);
    if (!started) {
      onError(
        'Voice input requires a Deepgram API key in API Key Vault or a browser supporting Web Speech.'
      );
      return;
    }

    if (typeof navigator !== 'undefined' && navigator.mediaDevices) {
      navigator.mediaDevices
        .getUserMedia({ audio: true })
        .then((stream) => {
          if (isStoppingRef.current) {
            stream.getTracks().forEach((t) => t.stop());
            return;
          }
          streamRef.current = stream;
          startAudioMeter(stream);
        })
        .catch(() => undefined);
    }

    startTimer();
    setVoiceMode('browser-live');
    setIsRecording(true);
  }, [
    emitLiveDictation,
    getCurrentInput,
    hasDeepgramKey,
    isRecording,
    isTranscribing,
    onError,
    onFinalTranscript,
    startAudioMeter,
    startBrowserLiveSpeech,
    startTimer,
    stopAudioMeter,
    stopRecording,
    stopTimer,
  ]);

  return {
    isRecording,
    isTranscribing,
    voiceMode,
    elapsedSeconds,
    audioLevels,
    toggleRecording: startRecording,
    stopRecording,
  };
}
