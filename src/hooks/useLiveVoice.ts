import { useCallback, useEffect, useRef, useState } from 'react';
import type { NovaIdentity, NovaMemory, VoiceName } from '../types/nova';
import { getSessionWsConnection } from '../utils/authFetch';

export type LiveVoiceStatus = 'idle' | 'connecting' | 'active' | 'error';

export interface LiveTranscriptItem {
  id: string;
  role: 'user' | 'assistant';
  text: string;
}

function pcmFloat32ToBase64(float32: Float32Array): string {
  const int16 = new Int16Array(float32.length);
  for (let i = 0; i < float32.length; i++) {
    const s = Math.max(-1, Math.min(1, float32[i]));
    int16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  const bytes = new Uint8Array(int16.buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToFloat32Pcm(base64: string): Float32Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const int16 = new Int16Array(bytes.buffer);
  const float32 = new Float32Array(int16.length);
  for (let i = 0; i < int16.length; i++) {
    float32[i] = int16[i] / 32768;
  }
  return float32;
}

export function useLiveVoice() {
  const [status, setStatus] = useState<LiveVoiceStatus>('idle');
  const [error, setError] = useState<string | null>(null);
  const [transcripts, setTranscripts] = useState<LiveTranscriptItem[]>([]);
  const [isSpeaking, setIsSpeaking] = useState(false);

  const wsRef = useRef<WebSocket | null>(null);
  const inputCtxRef = useRef<AudioContext | null>(null);
  const outputCtxRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const nextStartTimeRef = useRef<number>(0);
  const activeSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());

  const gainNodeRef = useRef<GainNode | null>(null);

  const clearAudioQueue = useCallback(() => {
    for (const src of activeSourcesRef.current) {
      try {
        src.stop();
      } catch {
        // already stopped
      }
    }
    activeSourcesRef.current.clear();
    if (outputCtxRef.current) {
      nextStartTimeRef.current = outputCtxRef.current.currentTime;
    }
    setIsSpeaking(false);
  }, []);

  const stopSession = useCallback(() => {
    clearAudioQueue();
    if (processorRef.current) {
      processorRef.current.disconnect();
      processorRef.current.onaudioprocess = null;
      processorRef.current = null;
    }
    if (gainNodeRef.current) {
      gainNodeRef.current.disconnect();
      gainNodeRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (inputCtxRef.current) {
      inputCtxRef.current.close().catch(() => {});
      inputCtxRef.current = null;
    }
    if (outputCtxRef.current) {
      outputCtxRef.current.close().catch(() => {});
      outputCtxRef.current = null;
    }
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
    }
    setStatus('idle');
    setIsSpeaking(false);
  }, [clearAudioQueue]);

  useEffect(() => {
    return () => {
      stopSession();
    };
  }, [stopSession]);

  const appendTranscript = useCallback((role: 'user' | 'assistant', chunkText: string) => {
    if (!chunkText) return;
    setTranscripts((prev) => {
      const last = prev[prev.length - 1];
      if (last && last.role === role) {
        return [
          ...prev.slice(0, -1),
          { ...last, text: last.text + chunkText },
        ];
      }
      return [...prev, { id: crypto.randomUUID(), role, text: chunkText }];
    });
  }, []);

  const startSession = useCallback(
    async (identity: NovaIdentity, memories: NovaMemory[], voiceName: VoiceName = 'Zephyr') => {
      stopSession();
      setError(null);
      setTranscripts([]);
      setStatus('connecting');

      try {
        const AudioCtx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        const inputCtx = new AudioCtx({ sampleRate: 16000 });
        const outputCtx = new AudioCtx({ sampleRate: 24000 });
        void inputCtx.resume().catch(() => {});
        void outputCtx.resume().catch(() => {});
        inputCtxRef.current = inputCtx;
        outputCtxRef.current = outputCtx;
        nextStartTimeRef.current = outputCtx.currentTime;

        const stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        });
        streamRef.current = stream;

        const wsConn = await getSessionWsConnection('/ws/live');
        const ws = new WebSocket(wsConn.url);
        wsRef.current = ws;

        ws.onopen = () => {
          ws.send(
            JSON.stringify({
              type: 'init',
              ...wsConn.initAuthPayload,
              identity,
              memories: memories.slice(0, 20).map((m) => ({ text: m.text, category: m.category })),
              voiceName,
            })
          );
        };

        ws.onmessage = (event) => {
          const msg = JSON.parse(event.data);
          if (msg.type === 'ready') {
            setStatus('active');
            void inputCtx.resume().catch(() => {});
            const source = inputCtx.createMediaStreamSource(stream);
            const processor = inputCtx.createScriptProcessor(4096, 1, 1);
            const silentGain = inputCtx.createGain();
            silentGain.gain.value = 0;
            processorRef.current = processor;
            gainNodeRef.current = silentGain;

            processor.onaudioprocess = (e) => {
              if (ws.readyState !== WebSocket.OPEN) return;
              const base64 = pcmFloat32ToBase64(e.inputBuffer.getChannelData(0));
              ws.send(JSON.stringify({ type: 'audio', data: base64 }));
            };

            source.connect(processor);
            processor.connect(silentGain);
            silentGain.connect(inputCtx.destination);
          } else if (msg.type === 'audio' && msg.data && outputCtxRef.current) {
            const float32 = base64ToFloat32Pcm(msg.data);
            const audioBuffer = outputCtxRef.current.createBuffer(1, float32.length, 24000);
            audioBuffer.copyToChannel(new Float32Array(float32), 0);

            const node = outputCtxRef.current.createBufferSource();
            node.buffer = audioBuffer;
            node.connect(outputCtxRef.current.destination);

            const now = outputCtxRef.current.currentTime;
            const startAt = Math.max(now, nextStartTimeRef.current);
            node.start(startAt);
            nextStartTimeRef.current = startAt + audioBuffer.duration;
            setIsSpeaking(true);
            activeSourcesRef.current.add(node);
            node.onended = () => {
              activeSourcesRef.current.delete(node);
              if (activeSourcesRef.current.size === 0) {
                setIsSpeaking(false);
              }
            };
          } else if (msg.type === 'input_transcript') {
            appendTranscript('user', msg.text);
          } else if (msg.type === 'output_transcript') {
            appendTranscript('assistant', msg.text);
          } else if (msg.type === 'interrupted') {
            clearAudioQueue();
          } else if (msg.type === 'error') {
            setError(msg.message || 'Errore connessione vocale Live.');
            setStatus('error');
          } else if (msg.type === 'closed') {
            stopSession();
          }
        };

        ws.onerror = () => {
          setError('Impossibile collegare il canale vocale dal vivo.');
          setStatus('error');
        };
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : 'Permesso microfono negato o dispositivo audio non disponibile.'
        );
        setStatus('error');
        stopSession();
      }
    },
    [appendTranscript, clearAudioQueue, stopSession]
  );

  return {
    status,
    error,
    transcripts,
    isSpeaking,
    startSession,
    stopSession,
  };
}
