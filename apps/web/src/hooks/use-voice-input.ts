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

export type VoiceMode =
  | 'deepgram-live'
  | 'deepgram-batch'
  | 'browser-live'
  | null;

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

function getBrowserSpeechCtor(): (new () => BrowserSpeechRecognition) | null {
  if (typeof window === 'undefined') {
    return null;
  }
  const speechWindow = window as WindowWithSpeech;
  return (
    speechWindow.SpeechRecognition ??
    speechWindow.webkitSpeechRecognition ??
    null
  );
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
  const synthWaveIdRef = useRef<number | null>(null);
  const speechEnergyRef = useRef(0.28);
  const timerIdRef = useRef<number | null>(null);

  const baseTextRef = useRef('');
  const lastLiveFullTextRef = useRef('');
  const committedTranscriptRef = useRef('');
  const streamingAvailableRef = useRef<boolean | null>(null);
  const isStoppingRef = useRef(false);
  const browserRestartCountRef = useRef(0);

  const stopAudioMeter = useCallback(() => {
    if (rafIdRef.current !== null) {
      cancelAnimationFrame(rafIdRef.current);
      rafIdRef.current = null;
    }
    if (synthWaveIdRef.current !== null) {
      window.clearInterval(synthWaveIdRef.current);
      synthWaveIdRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => undefined);
      audioCtxRef.current = null;
    }
    speechEnergyRef.current = 0.28;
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
        // AudioContext unavailable; keep fallback bars
      }
    },
    [stopAudioMeter]
  );

  // Smooth speech-reactive waveform for browser-live mode (avoids opening a
  // second competing mic stream alongside SpeechRecognition on macOS/Safari).
  const startSpeechReactiveMeter = useCallback(() => {
    stopAudioMeter();
    let phase = 0;
    synthWaveIdRef.current = window.setInterval(() => {
      phase += 0.45;
      const energy = speechEnergyRef.current;
      speechEnergyRef.current = Math.max(0.24, energy * 0.88);

      const nextLevels: number[] = [];
      for (let i = 0; i < WAVEFORM_BAR_COUNT; i++) {
        const centerWeight =
          1 - Math.abs(i - (WAVEFORM_BAR_COUNT - 1) / 2) / WAVEFORM_BAR_COUNT;
        const wave = 0.5 + 0.5 * Math.sin(phase + i * 0.75);
        const level = Math.min(
          1,
          Math.max(0.16, energy * centerWeight * (0.45 + 0.65 * wave))
        );
        nextLevels.push(level);
      }
      setAudioLevels(nextLevels);
    }, 70);
  }, [stopAudioMeter]);

  const emitLiveDictation = useCallback(
    (dictatedText: string) => {
      const nextFull = joinDictation(baseTextRef.current, dictatedText);
      lastLiveFullTextRef.current = nextFull;
      onLiveInputChange(nextFull);
    },
    [onLiveInputChange]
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

  const startBrowserLiveSpeech = useCallback((): boolean => {
    const SpeechCtor = getBrowserSpeechCtor();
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
        speechEnergyRef.current = 0.95;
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
        if (event.error === 'no-speech' && !isStoppingRef.current) {
          // Allow onend to cleanly restart while the user is still thinking
          return;
        }
        if (event.error !== 'aborted' && event.error !== 'no-speech') {
          onError(`Voice input error: ${event.error}`);
        }
        isStoppingRef.current = true;
        stopAudioMeter();
        stopTimer();
        setIsRecording(false);
        setVoiceMode(null);
        speechRef.current = null;
      };

      recognition.onend = () => {
        if (
          !isStoppingRef.current &&
          browserRestartCountRef.current < 3
        ) {
          browserRestartCountRef.current += 1;
          try {
            recognition.start();
            return;
          } catch {
            // Fall through to clean stop if browser refuses restart
          }
        }
        if (committedTranscriptRef.current) {
          onFinalTranscript?.(committedTranscriptRef.current);
        }
        stopAudioMeter();
        stopTimer();
        setIsRecording(false);
        setVoiceMode(null);
        speechRef.current = null;
      };

      browserRestartCountRef.current = 0;
      speechRef.current = recognition;
      recognition.start();
      startSpeechReactiveMeter();
      startTimer();
      setVoiceMode('browser-live');
      setIsRecording(true);
      return true;
    } catch {
      return false;
    }
  }, [
    emitLiveDictation,
    onError,
    onFinalTranscript,
    startSpeechReactiveMeter,
    startTimer,
    stopAudioMeter,
    stopTimer,
  ]);

  const startDeepgramBatch = useCallback(async (): Promise<boolean> => {
    if (
      !hasDeepgramKey ||
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof MediaRecorder === 'undefined'
    ) {
      return false;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      if (isStoppingRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return true;
      }

      streamRef.current = stream;
      startAudioMeter(stream);
      startTimer();

      const mimeType = getPreferredAudioMimeType();
      const baseMime = mimeType.split(';')[0]?.trim() || 'audio/webm';
      const recorder = new MediaRecorder(
        stream,
        mimeType ? { mimeType } : undefined
      );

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

        const blob = new Blob(chunksRef.current, { type: baseMime });
        chunksRef.current = [];
        if (blob.size < 1500) return;

        setIsTranscribing(true);
        try {
          const res = await transcribeAudioClip(blob);
          const text = res.transcript.trim();
          if (text.length > 0) {
            const current = getCurrentInput();
            if (
              current === lastLiveFullTextRef.current ||
              current === baseTextRef.current
            ) {
              emitLiveDictation(text);
            }
            onFinalTranscript?.(text);
          } else {
            onError('No speech detected in recording.');
          }
        } catch (err) {
          onError(
            err instanceof Error
              ? err.message
              : 'Deepgram transcription failed'
          );
        } finally {
          setIsTranscribing(false);
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setVoiceMode('deepgram-batch');
      setIsRecording(true);
      return true;
    } catch (err) {
      stopAudioMeter();
      stopTimer();
      onError(
        err instanceof Error
          ? `Microphone access failed: ${err.message}`
          : 'Microphone permission denied'
      );
      return true;
    }
  }, [
    emitLiveDictation,
    getCurrentInput,
    hasDeepgramKey,
    onError,
    onFinalTranscript,
    startAudioMeter,
    startTimer,
    stopAudioMeter,
    stopTimer,
  ]);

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

    // Check if Deepgram direct WebSocket streaming is available (cached after first check)
    let tokenInfo: Awaited<ReturnType<typeof requestDeepgramStreamingToken>> | null =
      null;
    if (hasDeepgramKey && streamingAvailableRef.current !== false) {
      tokenInfo = await requestDeepgramStreamingToken().catch(() => null);
      if (tokenInfo?.mode === 'streaming' && tokenInfo.token) {
        streamingAvailableRef.current = true;
      } else if (tokenInfo?.mode === 'batch') {
        streamingAvailableRef.current = false;
      }
    }

    if (isStoppingRef.current) {
      return;
    }

    // Tier 1: Direct Browser-to-Deepgram Nova-3 WebSocket Streaming (<200ms live dictation)
    if (
      tokenInfo?.mode === 'streaming' &&
      tokenInfo.token &&
      typeof navigator !== 'undefined' &&
      navigator.mediaDevices
    ) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });

        if (isStoppingRef.current) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }

        streamRef.current = stream;
        startAudioMeter(stream);
        startTimer();

        const mimeType = getPreferredAudioMimeType();
        const recorder = new MediaRecorder(
          stream,
          mimeType ? { mimeType } : undefined
        );
        mediaRecorderRef.current = recorder;

        const wsUrl = `wss://api.deepgram.com/v1/listen?model=${encodeURIComponent(
          tokenInfo.model
        )}&smart_format=true&punctuate=true&interim_results=true&endpointing=300`;
        const ws = new WebSocket(wsUrl, ['bearer', tokenInfo.token]);
        socketRef.current = ws;

        let fellBackFromLive = false;
        const fallbackToBatch = () => {
          if (
            fellBackFromLive ||
            isStoppingRef.current ||
            committedTranscriptRef.current.length > 0
          ) {
            return;
          }
          fellBackFromLive = true;
          streamingAvailableRef.current = false;
          if (recorder.state !== 'inactive') {
            recorder.stop();
          } else {
            stream.getTracks().forEach((track) => track.stop());
            streamRef.current = null;
            mediaRecorderRef.current = null;
          }
          socketRef.current = null;
          stopAudioMeter();
          stopTimer();
          setIsRecording(false);
          setVoiceMode(null);
          void startDeepgramBatch();
        };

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
            // Ignore control frames
          }
        };

        ws.onerror = () => {
          fallbackToBatch();
        };

        ws.onclose = () => {
          if (!isStoppingRef.current && committedTranscriptRef.current.length === 0) {
            fallbackToBatch();
          }
        };

        recorder.ondataavailable = (event) => {
          if (event.data.size > 0 && ws.readyState === WebSocket.OPEN) {
            ws.send(event.data);
          }
        };

        recorder.onstop = () => {
          stream.getTracks().forEach((track) => track.stop());
          streamRef.current = null;
          mediaRecorderRef.current = null;
          if (!fellBackFromLive && committedTranscriptRef.current) {
            onFinalTranscript?.(committedTranscriptRef.current);
          }
        };

        setVoiceMode('deepgram-live');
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

    // Tier 2: Reliable Deepgram Nova-3 Single-Container Batch Recording
    // Preferred over Browser Web Speech when a Deepgram key is available, so
    // Chrome/Brave/Arc/Safari users never hit flaky 1-second SpeechRecognition drops.
    if (await startDeepgramBatch()) {
      return;
    }

    // Tier 3: Browser Web Speech API fallback (only when no Deepgram key is configured)
    if (startBrowserLiveSpeech()) {
      return;
    }

    onError(
      'Voice input requires a Deepgram API key in API Key Vault or a browser supporting Web Speech.'
    );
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
    startDeepgramBatch,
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
