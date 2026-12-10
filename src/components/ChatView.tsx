import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Bookmark,
  BookmarkCheck,
  BookmarkPlus,
  Check,
  Clock,
  Copy,
  ExternalLink,
  Eye,
  FileText,
  Image as ImageIcon,
  Layers,
  Loader2,
  MessageSquarePlus,
  Mic,
  MicOff,
  Paperclip,
  PhoneOff,
  Radio,
  RefreshCw,
  RotateCcw,
  Send,
  Smartphone,
  Trash2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type {
  ChatAttachment,
  ChatModelChoice,
  NovaBrain,
  NovaLocalPreferences,
  NovaMemory,
  RecalledMemory,
  VoiceName,
} from '../types/nova';
import type { BrainToBuilderHandoff } from '../types/appBuilder';
import type { UniversalChatHit } from '../types/universalMemory';
import { useLiveVoice } from '../hooks/useLiveVoice';
import {
  getSessionWsConnection,
  sessionAiFetch,
} from '../utils/authFetch';
import { apiUrl } from '../utils/platform';
import { buildHandoffFromCentralBrain, detectAppBuilderIntent } from '../utils/brainBuilderBridge';
import { buildChatRequestContext } from '../utils/chatContextBuilder';

interface ChatViewProps {
  brain: NovaBrain;
  initialMode?: 'text' | 'live';
  focusMessageId?: string | null;
  draftPrompt?: string | null;
  onConsumeDraftPrompt?: () => void;
  onNewChat: () => void;
  onTogglePinChat?: (chatId: string) => void;
  onAppendMessage: (msg: {
    chatId?: string;
    role: 'user' | 'assistant';
    text: string;
    date: string;
    recalledMemories?: RecalledMemory[];
    attachments?: ChatAttachment[];
    modelUsed?: string;
    switchNotice?: string;
    isError?: boolean;
  }) => string;
  onUpdateMessage: (
    id: string,
    patch: {
      text?: string;
      recalledMemories?: RecalledMemory[];
      modelUsed?: string;
      switchNotice?: string;
      isError?: boolean;
      publishedSlot?: {
        slot: string;
        url: string;
        updatedAt?: string;
      };
    }
  ) => void;
  onClearConversations: () => void;
  onSaveMemory: (text: string, category?: string) => Promise<unknown>;
  onCacheEmbeddings: (map: Record<string, number[]>) => void;
  localPreferences?: NovaLocalPreferences;
  onUpdateLocalPreferences?: (
    patch: Partial<Omit<NovaLocalPreferences, 'updatedAt'>>
  ) => Promise<unknown> | void;
  onLaunchAppBuilder?: (handoff: BrainToBuilderHandoff) => void;
  onGetCrossChatMemories?: (query: string, activeChatId?: string) => NovaMemory[];
  onFindUniversalChatHits?: (query: string, activeChatId?: string) => UniversalChatHit[];
}

const MAX_CHAT_ATTACHMENTS = 4;
const MAX_CHAT_FILE_BYTES = 12 * 1024 * 1024;
type SupportedAttachmentMime = 'application/pdf' | 'image/png' | 'image/jpeg';

function resolveSupportedMime(file: File): SupportedAttachmentMime | null {
  if (
    file.type === 'application/pdf' ||
    file.type === 'image/png' ||
    file.type === 'image/jpeg'
  ) {
    return file.type;
  }
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  return null;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      resolve(result.split(',')[1] || '');
    };
    reader.onerror = () => reject(new Error(`Impossibile leggere ${file.name}`));
    reader.readAsDataURL(file);
  });
}

function createCompactImagePreview(dataUrl: string): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const maxDim = 480;
      const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
      const width = Math.max(1, Math.round(img.width * scale));
      const height = Math.max(1, Math.round(img.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve('');
        return;
      }
      ctx.drawImage(img, 0, 0, width, height);
      resolve(canvas.toDataURL('image/jpeg', 0.76));
    };
    img.onerror = () => resolve('');
    img.src = dataUrl;
  });
}

function downsampleAndEncodePcm16(input: Float32Array, inputSampleRate: number): string {
  const targetRate = 16000;
  let samples: Float32Array;

  if (!inputSampleRate || inputSampleRate === targetRate) {
    samples = input;
  } else {
    const ratio = inputSampleRate / targetRate;
    const newLength = Math.max(1, Math.round(input.length / ratio));
    samples = new Float32Array(newLength);
    let offsetResult = 0;
    let offsetBuffer = 0;
    while (offsetResult < samples.length) {
      const nextOffsetBuffer = Math.min(input.length, Math.round((offsetResult + 1) * ratio));
      let accum = 0;
      let count = 0;
      for (let i = offsetBuffer; i < nextOffsetBuffer; i++) {
        accum += input[i];
        count++;
      }
      samples[offsetResult] = count > 0 ? accum / count : 0;
      offsetResult++;
      offsetBuffer = nextOffsetBuffer;
    }
  }

  const int16 = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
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

function normalizeItalianDictationSpacing(raw: string): string {
  return raw
    .replace(/[ \t]+([,.?!:;)\]])/g, '$1')
    .replace(/([,?!;])([A-Za-zÀ-ÖØ-öø-ÿ])/g, '$1 $2')
    .replace(/ {2,}/g, ' ')
    .trim();
}

function joinDictationText(base: string, finalized: string, interim: string): string {
  const cleanFinal = normalizeItalianDictationSpacing(finalized);
  const cleanInterim = normalizeItalianDictationSpacing(interim);
  const tail = [cleanFinal, cleanInterim].filter(Boolean).join(' ').trim();
  const baseTrimmed = base.trimEnd();
  if (!baseTrimmed) return tail;
  if (!tail) return baseTrimmed;
  return `${baseTrimmed} ${tail}`;
}

function describeMicrophoneError(err: unknown): string {
  const name = err instanceof Error ? err.name : '';
  const msg = err instanceof Error ? err.message : String(err);
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || /denied|permission/i.test(msg)) {
    return 'Permesso microfono negato. Abilita l’accesso al microfono nelle impostazioni del browser o del dispositivo.';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'Nessun microfono rilevato su questo dispositivo.';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'Il microfono è temporaneamente occupato da un’altra applicazione.';
  }
  return 'Microfono non disponibile o permesso negato su questo dispositivo.';
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const idx = result.indexOf(',');
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Errore conversione registrazione audio.'));
    reader.readAsDataURL(blob);
  });
}

const URL_MATCH_REGEX = /(https?:\/\/[^\s<>()]+|\/slots\/[a-z0-9][a-z0-9_-]{0,47})/gi;

const LinkifiedText: React.FC<{ text: string }> = ({ text }) => {
  if (!text) return null;
  const nodes: React.ReactNode[] = [];
  let lastIndex = 0;
  URL_MATCH_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = URL_MATCH_REGEX.exec(text)) !== null) {
    const matchStart = match.index;
    if (matchStart > lastIndex) {
      nodes.push(text.slice(lastIndex, matchStart));
    }

    let rawUrl = match[0];
    let trailingPunct = '';
    while (/[.,;:!?)]$/.test(rawUrl)) {
      trailingPunct = rawUrl.slice(-1) + trailingPunct;
      rawUrl = rawUrl.slice(0, -1);
    }

    const isSafeHref =
      /^https?:\/\//i.test(rawUrl) || /^\/slots\/[a-z0-9][a-z0-9_-]{0,47}$/i.test(rawUrl);
    if (isSafeHref) {
      const resolvedHref = rawUrl.startsWith('/slots/') ? apiUrl(rawUrl) : rawUrl;
      nodes.push(
        <a
          key={`link_${matchStart}`}
          href={resolvedHref}
          target="_blank"
          rel="noopener noreferrer"
          className="underline decoration-[#8CA4FF]/70 underline-offset-2 text-[#9DB4FF] hover:text-white break-all"
        >
          {rawUrl}
        </a>
      );
    } else {
      nodes.push(rawUrl);
    }

    if (trailingPunct) {
      nodes.push(trailingPunct);
    }
    lastIndex = matchStart + match[0].length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }

  return <>{nodes}</>;
};

const VOICES: Array<{ id: VoiceName; label: string }> = [
  { id: 'Kore', label: 'Kore (Calda)' },
  { id: 'Zephyr', label: 'Zephyr (Naturale)' },
  { id: 'Puck', label: 'Puck (Brillante)' },
  { id: 'Charon', label: 'Charon (Profonda)' },
  { id: 'Fenrir', label: 'Fenrir (Decisa)' },
];

const CHAT_MODELS: Array<{ id: ChatModelChoice; label: string }> = [
  { id: 'auto', label: 'Modello: Auto (Hydrogen + Fallback)' },
  { id: 'gemini-4-hydrogen', label: 'Modello: Gemini 4 Hydrogen' },
  { id: 'gemini-3.1-flash-lite', label: 'Modello: Gemini 3.1 Flash Lite (Veloce)' },
];

export const ChatView: React.FC<ChatViewProps> = ({
  brain,
  initialMode = 'text',
  focusMessageId,
  draftPrompt,
  onConsumeDraftPrompt,
  onNewChat,
  onTogglePinChat,
  onAppendMessage,
  onUpdateMessage,
  onClearConversations,
  onSaveMemory,
  onCacheEmbeddings,
  localPreferences,
  onUpdateLocalPreferences,
  onLaunchAppBuilder,
  onGetCrossChatMemories,
  onFindUniversalChatHits,
}) => {
  const [mode, setMode] = useState<'text' | 'live'>(initialMode);
  const [input, setInput] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [switchBannerMsg, setSwitchBannerMsg] = useState<string | null>(null);
  const [autoSpeak, setAutoSpeak] = useState(localPreferences?.autoSpeak ?? false);
  const [autoSwitchOn503, setAutoSwitchOn503] = useState(
    localPreferences?.autoSwitchOn503 ?? true
  );
  const [speakingMsgId, setSpeakingMsgId] = useState<string | null>(null);
  const [isDictating, setIsDictating] = useState(false);
  const [isConnectingDictation, setIsConnectingDictation] = useState(false);
  const [isFinalizingDictation, setIsFinalizingDictation] = useState(false);
  const [dictationEngineLabel, setDictationEngineLabel] = useState<
    'live' | 'recorder' | 'browser' | null
  >(null);
  const [dictationLevel, setDictationLevel] = useState(0);
  const [suggestedMemory, setSuggestedMemory] = useState<{ text: string; category: string } | null>(null);
  const [suggestedAppHandoff, setSuggestedAppHandoff] = useState<BrainToBuilderHandoff | null>(null);
  const [memorySavedToast, setMemorySavedToast] = useState(false);
  const [selectedVoice, setSelectedVoice] = useState<VoiceName>(
    brain.identity.voiceName || 'Kore'
  );
  const [preferredModel, setPreferredModel] = useState<ChatModelChoice>(
    localPreferences?.preferredModel || 'auto'
  );
  const [confirmClear, setConfirmClear] = useState(false);
  const [pendingAttachments, setPendingAttachments] = useState<ChatAttachment[]>([]);
  const [isLoadingFiles, setIsLoadingFiles] = useState(false);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [copiedSlotMsgId, setCopiedSlotMsgId] = useState<string | null>(null);
  const [previewAttachment, setPreviewAttachment] = useState<{
    name: string;
    mimeType: SupportedAttachmentMime;
    size: number;
    url: string;
  } | null>(null);

  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const msgRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const attachmentSessionUrlsRef = useRef<Map<string, string>>(new Map());
  const lastTurnRef = useRef<{ text: string; attachments: ChatAttachment[] } | null>(null);

  // Online & fallback dictation refs
  const dictWsRef = useRef<WebSocket | null>(null);
  const dictStreamRef = useRef<MediaStream | null>(null);
  const dictAudioCtxRef = useRef<AudioContext | null>(null);
  const dictProcessorRef = useRef<ScriptProcessorNode | null>(null);
  const dictWorkletNodeRef = useRef<AudioWorkletNode | null>(null);
  const dictWorkletUrlRef = useRef<string | null>(null);
  const dictGainRef = useRef<GainNode | null>(null);
  const dictAnalyserRef = useRef<AnalyserNode | null>(null);
  const dictMeterRafRef = useRef<number | null>(null);
  const dictRecorderRef = useRef<MediaRecorder | null>(null);
  const dictRecorderChunksRef = useRef<Blob[]>([]);
  const dictModeRef = useRef<'idle' | 'live_ws' | 'recorder' | 'browser'>('idle');
  const dictActiveRef = useRef(false);
  const dictFlushTimerRef = useRef<number | null>(null);
  const dictLastLevelAtRef = useRef(0);
  const speechRecRef = useRef<{ stop: () => void; abort?: () => void } | null>(null);
  const dictBaseInputRef = useRef('');
  const dictFinalizedRef = useRef('');
  const dictInterimRef = useRef('');

  const liveVoice = useLiveVoice();

  const activeChatId = brain.activeChatId || brain.chatSessions?.[0]?.id || '';
  const activeSession =
    brain.chatSessions?.find((s) => s.id === activeChatId) || brain.chatSessions?.[0];
  const activeMessages = brain.conversations.filter(
    (m) => !activeChatId || !m.chatId || m.chatId === activeChatId
  );
  const activeStartTime = activeSession?.startedAt
    ? new Date(activeSession.startedAt).toLocaleTimeString('it-IT', {
        hour: '2-digit',
        minute: '2-digit',
      })
    : '--:--';
  const activeStartDate = activeSession?.startedAt
    ? new Date(activeSession.startedAt).toLocaleDateString('it-IT', {
        day: 'numeric',
        month: 'short',
      })
    : '';

  useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);

  useEffect(() => {
    if (!localPreferences) return;
    setAutoSpeak(localPreferences.autoSpeak);
    setAutoSwitchOn503(localPreferences.autoSwitchOn503);
    setPreferredModel(localPreferences.preferredModel);
  }, [
    localPreferences?.autoSpeak,
    localPreferences?.autoSwitchOn503,
    localPreferences?.preferredModel,
  ]);

  useEffect(() => {
    if (draftPrompt) {
      setInput(draftPrompt);
      onConsumeDraftPrompt?.();
    }
  }, [draftPrompt, onConsumeDraftPrompt]);

  useEffect(() => {
    if (focusMessageId && msgRefs.current[focusMessageId]) {
      msgRefs.current[focusMessageId]?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [focusMessageId, activeChatId]);

  useEffect(() => {
    if (!focusMessageId) {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [activeMessages.length, activeChatId, isSending, focusMessageId]);

  const releaseDictationAudioHardware = (keepStream = false) => {
    if (dictMeterRafRef.current !== null) {
      window.cancelAnimationFrame(dictMeterRafRef.current);
      dictMeterRafRef.current = null;
    }
    if (dictWorkletNodeRef.current) {
      try {
        dictWorkletNodeRef.current.port.onmessage = null;
        dictWorkletNodeRef.current.disconnect();
      } catch {
        // ignore
      }
      dictWorkletNodeRef.current = null;
    }
    if (dictWorkletUrlRef.current) {
      URL.revokeObjectURL(dictWorkletUrlRef.current);
      dictWorkletUrlRef.current = null;
    }
    if (dictProcessorRef.current) {
      dictProcessorRef.current.disconnect();
      dictProcessorRef.current.onaudioprocess = null;
      dictProcessorRef.current = null;
    }
    if (dictAnalyserRef.current) {
      dictAnalyserRef.current.disconnect();
      dictAnalyserRef.current = null;
    }
    if (dictGainRef.current) {
      dictGainRef.current.disconnect();
      dictGainRef.current = null;
    }
    if (!keepStream && dictStreamRef.current) {
      dictStreamRef.current.getTracks().forEach((t) => t.stop());
      dictStreamRef.current = null;
    }
    if (dictAudioCtxRef.current) {
      void dictAudioCtxRef.current.close().catch(() => {});
      dictAudioCtxRef.current = null;
    }
    setDictationLevel(0);
  };

  const finalizeDictationTeardown = () => {
    if (dictFlushTimerRef.current !== null) {
      window.clearTimeout(dictFlushTimerRef.current);
      dictFlushTimerRef.current = null;
    }
    if (dictRecorderRef.current && dictRecorderRef.current.state !== 'inactive') {
      try {
        dictRecorderRef.current.onstop = null;
        dictRecorderRef.current.stop();
      } catch {
        // ignore
      }
    }
    dictRecorderRef.current = null;
    dictRecorderChunksRef.current = [];
    releaseDictationAudioHardware(false);
    if (dictWsRef.current) {
      try {
        dictWsRef.current.close();
      } catch {
        // ignore
      }
      dictWsRef.current = null;
    }
    if (speechRecRef.current) {
      try {
        speechRecRef.current.stop();
      } catch {
        // ignore
      }
      speechRecRef.current = null;
    }
    const trailing = joinDictationText(
      dictBaseInputRef.current,
      dictFinalizedRef.current,
      dictInterimRef.current
    );
    if (trailing && (dictFinalizedRef.current || dictInterimRef.current)) {
      setInput(trailing);
    }
    dictFinalizedRef.current = '';
    dictInterimRef.current = '';
    dictModeRef.current = 'idle';
    dictActiveRef.current = false;
    setIsConnectingDictation(false);
    setIsDictating(false);
    setIsFinalizingDictation(false);
    setDictationEngineLabel(null);
  };

  const stopOnlineDictation = (immediate = false) => {
    if (immediate) {
      finalizeDictationTeardown();
      return;
    }

    if (
      dictModeRef.current === 'recorder' &&
      dictRecorderRef.current &&
      dictRecorderRef.current.state !== 'inactive'
    ) {
      releaseDictationAudioHardware(false);
      dictActiveRef.current = false;
      setIsDictating(false);
      setIsConnectingDictation(false);
      setIsFinalizingDictation(true);
      try {
        dictRecorderRef.current.stop();
      } catch {
        finalizeDictationTeardown();
      }
      return;
    }

    if (
      dictModeRef.current !== 'live_ws' ||
      !dictWsRef.current ||
      dictWsRef.current.readyState !== WebSocket.OPEN ||
      !dictActiveRef.current
    ) {
      finalizeDictationTeardown();
      return;
    }

    // Release mic immediately while asking server to flush trailing speech chunk
    releaseDictationAudioHardware(false);
    dictActiveRef.current = false;
    setIsDictating(false);
    setIsConnectingDictation(false);
    setIsFinalizingDictation(true);
    try {
      dictWsRef.current.send(JSON.stringify({ type: 'stop' }));
      dictFlushTimerRef.current = window.setTimeout(() => {
        finalizeDictationTeardown();
      }, 4500);
    } catch {
      finalizeDictationTeardown();
    }
  };

  useEffect(() => {
    const urlMap = attachmentSessionUrlsRef.current;
    return () => {
      finalizeDictationTeardown();
      urlMap.forEach((url) => URL.revokeObjectURL(url));
      urlMap.clear();
    };
  }, []);

  const startMediaRecorderFallback = async (
    stream: MediaStream,
    baseText: string
  ): Promise<boolean> => {
    if (typeof MediaRecorder === 'undefined') return false;
    try {
      const preferredMimes = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/mp4',
        'audio/ogg;codecs=opus',
      ];
      const mimeType =
        preferredMimes.find((m) => {
          try {
            return MediaRecorder.isTypeSupported(m);
          } catch {
            return false;
          }
        }) || '';

      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);

      dictModeRef.current = 'recorder';
      dictActiveRef.current = true;
      dictBaseInputRef.current = baseText;
      dictFinalizedRef.current = '';
      dictInterimRef.current = '';
      dictRecorderChunksRef.current = [];
      dictRecorderRef.current = recorder;

      // Live mic level bar while recording
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        try {
          const meterCtx = new AudioCtx();
          dictAudioCtxRef.current = meterCtx;
          const src = meterCtx.createMediaStreamSource(stream);
          const analyser = meterCtx.createAnalyser();
          analyser.fftSize = 256;
          src.connect(analyser);
          dictAnalyserRef.current = analyser;
          const dataArray = new Uint8Array(analyser.frequencyBinCount);
          const tick = () => {
            if (!dictAnalyserRef.current || dictModeRef.current !== 'recorder') return;
            dictAnalyserRef.current.getByteTimeDomainData(dataArray);
            let sum = 0;
            for (let i = 0; i < dataArray.length; i++) {
              const v = (dataArray[i] - 128) / 128;
              sum += v * v;
            }
            const rms = Math.sqrt(sum / dataArray.length);
            setDictationLevel(Math.min(1, rms * 10));
            dictMeterRafRef.current = window.requestAnimationFrame(tick);
          };
          dictMeterRafRef.current = window.requestAnimationFrame(tick);
        } catch {
          // Non-fatal if meter AudioContext fails
        }
      }

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          dictRecorderChunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = () => {
        const chunks = dictRecorderChunksRef.current;
        dictRecorderChunksRef.current = [];
        stream.getTracks().forEach((t) => t.stop());
        if (dictStreamRef.current === stream) {
          dictStreamRef.current = null;
        }
        const blobMime = recorder.mimeType || mimeType || 'audio/webm';
        const blob = new Blob(chunks, { type: blobMime });

        if (blob.size < 400) {
          finalizeDictationTeardown();
          return;
        }

        void (async () => {
          try {
            const audioBase64 = await blobToBase64(blob);
            const resp = await sessionAiFetch(
              '/api/voice/transcribe',
              '/api/guest/voice/transcribe',
              {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ audioBase64, mimeType: blobMime }),
              }
            );
            const data = (await resp.json().catch(() => ({}))) as {
              transcript?: string;
              error?: string;
            };
            if (!resp.ok) {
              throw new Error(data.error || 'Trascrizione vocale non riuscita.');
            }
            if (data.transcript && data.transcript.trim()) {
              dictFinalizedRef.current = data.transcript.trim();
            }
          } catch (err) {
            setErrorMsg(
              err instanceof Error ? err.message : 'Errore durante la trascrizione vocale.'
            );
          } finally {
            finalizeDictationTeardown();
          }
        })();
      };

      recorder.start(250);
      setIsConnectingDictation(false);
      setIsDictating(true);
      setDictationEngineLabel('recorder');
      return true;
    } catch {
      return false;
    }
  };

  const startBrowserSpeechFallback = (baseText: string): boolean => {
    const SpeechRec =
      (
        window as unknown as {
          SpeechRecognition?: new () => unknown;
          webkitSpeechRecognition?: new () => unknown;
        }
      ).SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: new () => unknown })
        .webkitSpeechRecognition;

    if (!SpeechRec) return false;

    try {
      const rec = new SpeechRec() as {
        lang: string;
        continuous: boolean;
        interimResults: boolean;
        onresult: (e: {
          results: ArrayLike<{ isFinal?: boolean } & ArrayLike<{ transcript: string }>>;
        }) => void;
        onerror: () => void;
        onend: () => void;
        start: () => void;
        stop: () => void;
        abort?: () => void;
      };
      rec.lang = 'it-IT';
      rec.continuous = true;
      rec.interimResults = true;
      speechRecRef.current = rec;
      dictModeRef.current = 'browser';
      dictActiveRef.current = true;
      dictBaseInputRef.current = baseText;
      dictFinalizedRef.current = '';
      dictInterimRef.current = '';

      rec.onresult = (e) => {
        let finalPart = '';
        let interimPart = '';
        for (let i = 0; i < e.results.length; i++) {
          const res = e.results[i];
          const txt = res[0]?.transcript || '';
          if (res.isFinal) {
            finalPart += `${txt} `;
          } else {
            interimPart += txt;
          }
        }
        dictFinalizedRef.current = finalPart.trim();
        dictInterimRef.current = interimPart.trim();
        setInput(
          joinDictationText(
            dictBaseInputRef.current,
            dictFinalizedRef.current,
            dictInterimRef.current
          )
        );
      };

      rec.onerror = () => {
        stopOnlineDictation(true);
      };

      rec.onend = () => {
        stopOnlineDictation(true);
      };

      rec.start();
      setIsConnectingDictation(false);
      setIsDictating(true);
      setDictationEngineLabel('browser');
      return true;
    } catch {
      return false;
    }
  };

  const attachLivePcmCapture = async (
    audioCtx: AudioContext,
    stream: MediaStream,
    ws: WebSocket
  ) => {
    void audioCtx.resume().catch(() => {});
    const source = audioCtx.createMediaStreamSource(stream);
    const silentGain = audioCtx.createGain();
    silentGain.gain.value = 0;
    dictGainRef.current = silentGain;

    const handlePcmFrame = (channelData: Float32Array) => {
      if (ws.readyState !== WebSocket.OPEN) return;
      const now = performance.now();
      if (now - dictLastLevelAtRef.current > 90) {
        dictLastLevelAtRef.current = now;
        let sum = 0;
        for (let i = 0; i < channelData.length; i += 8) {
          sum += channelData[i] * channelData[i];
        }
        const rms = Math.sqrt(sum / Math.max(1, channelData.length / 8));
        setDictationLevel(Math.min(1, rms * 10));
      }
      const pcmBase64 = downsampleAndEncodePcm16(channelData, audioCtx.sampleRate);
      ws.send(JSON.stringify({ type: 'audio', data: pcmBase64 }));
    };

    // Prefer AudioWorkletNode (modern, non-blocking) and seamlessly fall back to ScriptProcessorNode
    if (audioCtx.audioWorklet && typeof AudioWorkletNode !== 'undefined') {
      try {
        const workletCode = `
          class NovaDictationProcessor extends AudioWorkletProcessor {
            constructor() {
              super();
              this._buf = new Float32Array(2048);
              this._offset = 0;
            }
            process(inputs) {
              const input = inputs[0]?.[0];
              if (!input) return true;
              let idx = 0;
              while (idx < input.length) {
                const space = this._buf.length - this._offset;
                const copyLen = Math.min(space, input.length - idx);
                this._buf.set(input.subarray(idx, idx + copyLen), this._offset);
                this._offset += copyLen;
                idx += copyLen;
                if (this._offset >= this._buf.length) {
                  this.port.postMessage(this._buf);
                  this._buf = new Float32Array(2048);
                  this._offset = 0;
                }
              }
              return true;
            }
          }
          registerProcessor('nova-dictation-processor', NovaDictationProcessor);
        `;
        const blobUrl = URL.createObjectURL(
          new Blob([workletCode], { type: 'application/javascript' })
        );
        dictWorkletUrlRef.current = blobUrl;
        await audioCtx.audioWorklet.addModule(blobUrl);
        if (!dictActiveRef.current || ws.readyState !== WebSocket.OPEN) {
          return;
        }
        const workletNode = new AudioWorkletNode(audioCtx, 'nova-dictation-processor');
        dictWorkletNodeRef.current = workletNode;
        workletNode.port.onmessage = (ev) => {
          if (ev.data instanceof Float32Array) {
            handlePcmFrame(ev.data);
          }
        };
        source.connect(workletNode);
        workletNode.connect(silentGain);
        silentGain.connect(audioCtx.destination);
        return;
      } catch {
        if (dictWorkletUrlRef.current) {
          URL.revokeObjectURL(dictWorkletUrlRef.current);
          dictWorkletUrlRef.current = null;
        }
      }
    }

    const processor = audioCtx.createScriptProcessor(4096, 1, 1);
    dictProcessorRef.current = processor;
    processor.onaudioprocess = (ev) => {
      handlePcmFrame(ev.inputBuffer.getChannelData(0));
    };
    source.connect(processor);
    processor.connect(silentGain);
    silentGain.connect(audioCtx.destination);
  };

  const startOnlineDictation = async () => {
    if (isDictating || isConnectingDictation || isFinalizingDictation) {
      stopOnlineDictation(isConnectingDictation || isFinalizingDictation);
      return;
    }

    setErrorMsg(null);
    const baseText = input.trim();
    dictBaseInputRef.current = baseText;
    dictFinalizedRef.current = '';
    dictInterimRef.current = '';

    // When offline, skip WebSocket immediately and use browser speech if available
    if (!navigator.onLine) {
      if (startBrowserSpeechFallback(baseText)) return;
      setErrorMsg('Sei offline e questo browser non supporta la dettatura vocale locale.');
      return;
    }

    // Create & unlock AudioContext synchronously inside user click gesture (critical for iOS Safari)
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    let preUnlockedCtx: AudioContext | null = null;
    if (AudioCtx) {
      try {
        preUnlockedCtx = new AudioCtx();
        void preUnlockedCtx.resume().catch(() => {});
      } catch {
        preUnlockedCtx = null;
      }
    }

    if (navigator.mediaDevices?.getUserMedia) {
      setIsConnectingDictation(true);
      dictAudioCtxRef.current = preUnlockedCtx;
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
        dictStreamRef.current = stream;
      } catch (micErr) {
        finalizeDictationTeardown();
        if (startBrowserSpeechFallback(baseText)) {
          return;
        }
        setErrorMsg(describeMicrophoneError(micErr));
        return;
      }

      if (!preUnlockedCtx) {
        if (await startMediaRecorderFallback(stream, baseText)) return;
        releaseDictationAudioHardware(false);
        if (startBrowserSpeechFallback(baseText)) return;
        finalizeDictationTeardown();
        setErrorMsg('Sistema audio non supportato su questo dispositivo.');
        return;
      }

      if (preUnlockedCtx.state === 'suspended') {
        await preUnlockedCtx.resume().catch(() => {});
      }

      const activateFallbackChain = async (fallbackErrMsg?: string) => {
        // Keep the open MediaStream alive for MediaRecorder + /api/voice/transcribe
        releaseDictationAudioHardware(true);
        if (await startMediaRecorderFallback(stream, baseText)) {
          return;
        }
        releaseDictationAudioHardware(false);
        if (startBrowserSpeechFallback(baseText)) {
          return;
        }
        finalizeDictationTeardown();
        setErrorMsg(fallbackErrMsg || 'Impossibile avviare il servizio di dettatura vocale.');
      };

      const wsConn = await getSessionWsConnection('/ws/transcribe');
      const ws = new WebSocket(wsConn.url);
      dictWsRef.current = ws;

      let openedSuccessfully = false;
      const readyTimer = window.setTimeout(() => {
        if (!openedSuccessfully) {
          try {
            ws.close();
          } catch {
            // ignore
          }
          void activateFallbackChain('Connessione lenta alla dettatura live: usa la registrazione AI.');
        }
      }, 4800);

      ws.onopen = () => {
        ws.send(JSON.stringify({ type: 'init', lang: 'it-IT', ...wsConn.initAuthPayload }));
      };

      ws.onmessage = (event) => {
        const msg = JSON.parse(event.data);
        if (msg.type === 'ready') {
          window.clearTimeout(readyTimer);
          openedSuccessfully = true;
          dictModeRef.current = 'live_ws';
          dictActiveRef.current = true;
          setIsConnectingDictation(false);
          setIsDictating(true);
          setDictationEngineLabel('live');
          void attachLivePcmCapture(preUnlockedCtx, stream, ws);
        } else if (msg.type === 'interim' && typeof msg.text === 'string') {
          dictInterimRef.current = msg.text;
          setInput(
            joinDictationText(
              dictBaseInputRef.current,
              dictFinalizedRef.current,
              dictInterimRef.current
            )
          );
        } else if (msg.type === 'final' && typeof msg.text === 'string') {
          dictFinalizedRef.current = [dictFinalizedRef.current, msg.text.trim()]
            .filter(Boolean)
            .join(' ');
          dictInterimRef.current = '';
          setInput(
            joinDictationText(
              dictBaseInputRef.current,
              dictFinalizedRef.current,
              ''
            )
          );
        } else if (msg.type === 'flushed') {
          finalizeDictationTeardown();
        } else if (msg.type === 'error') {
          window.clearTimeout(readyTimer);
          if (!openedSuccessfully) {
            void activateFallbackChain(msg.message);
            return;
          }
          finalizeDictationTeardown();
          setErrorMsg(msg.message || 'Errore nella dettatura online.');
        } else if (msg.type === 'closed') {
          window.clearTimeout(readyTimer);
          finalizeDictationTeardown();
        }
      };

      ws.onerror = () => {
        window.clearTimeout(readyTimer);
        if (!openedSuccessfully) {
          void activateFallbackChain('Connessione WebSocket non disponibile.');
          return;
        }
        finalizeDictationTeardown();
        setErrorMsg('Impossibile connettersi al servizio di dettatura online.');
      };

      return;
    }

    if (preUnlockedCtx) {
      void preUnlockedCtx.close().catch(() => {});
    }
    if (startBrowserSpeechFallback(baseText)) {
      return;
    }

    setErrorMsg('Microfono non disponibile o permesso negato su questo dispositivo.');
  };

  const stopAudioPlayback = () => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    setSpeakingMsgId(null);
  };

  const speakText = async (msgId: string, text: string) => {
    if (!text.trim()) return;
    if (speakingMsgId === msgId) {
      stopAudioPlayback();
      return;
    }
    stopAudioPlayback();
    setSpeakingMsgId(msgId);
    try {
      const resp = await sessionAiFetch('/api/voice/tts', '/api/guest/voice/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: text.slice(0, 3200), voiceName: selectedVoice }),
      });
      const data = await resp.json();
      if (!resp.ok || !data.audioBase64) {
        throw new Error(data.error || 'Sintesi vocale non riuscita.');
      }
      const audio = new Audio(`data:${data.mimeType || 'audio/wav'};base64,${data.audioBase64}`);
      audioRef.current = audio;
      audio.onended = () => setSpeakingMsgId(null);
      audio.onerror = () => setSpeakingMsgId(null);
      await audio.play();
    } catch (err) {
      setSpeakingMsgId(null);
      setErrorMsg(err instanceof Error ? err.message : 'Errore sintesi vocale.');
    }
  };

  const handleFilesSelected = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setErrorMsg(null);

    const remainingSlots = MAX_CHAT_ATTACHMENTS - pendingAttachments.length;
    if (remainingSlots <= 0) {
      setErrorMsg(`Puoi allegare fino a ${MAX_CHAT_ATTACHMENTS} file per messaggio.`);
      return;
    }

    const chosen = Array.from(fileList).slice(0, remainingSlots);
    const nextAttachments: ChatAttachment[] = [];
    setIsLoadingFiles(true);

    try {
      for (const file of chosen) {
        const mimeType = resolveSupportedMime(file);
        if (!mimeType) {
          setErrorMsg(`Formato non supportato (${file.name}). Usa solo PDF, PNG o JPEG.`);
          continue;
        }
        if (file.size > MAX_CHAT_FILE_BYTES) {
          setErrorMsg(`Il file "${file.name}" supera il limite di 12 MB.`);
          continue;
        }

        try {
          const dataBase64 = await readFileAsBase64(file);
          if (!dataBase64) continue;

          const id = crypto.randomUUID();
          const objectUrl = URL.createObjectURL(file);
          attachmentSessionUrlsRef.current.set(id, objectUrl);

          let previewUrl: string | undefined;
          if (mimeType === 'image/png' || mimeType === 'image/jpeg') {
            const compact = await createCompactImagePreview(`data:${mimeType};base64,${dataBase64}`);
            if (compact) previewUrl = compact;
          }

          nextAttachments.push({
            id,
            name: file.name,
            mimeType,
            size: file.size,
            dataBase64,
            previewUrl,
          });
        } catch (err) {
          setErrorMsg(err instanceof Error ? err.message : 'Errore lettura allegato.');
        }
      }

      if (nextAttachments.length > 0) {
        setPendingAttachments((prev) => [...prev, ...nextAttachments].slice(0, MAX_CHAT_ATTACHMENTS));
      }
    } finally {
      setIsLoadingFiles(false);
    }
  };

  const removePendingAttachment = (id: string) => {
    setPendingAttachments((prev) => prev.filter((att) => att.id !== id));
    const url = attachmentSessionUrlsRef.current.get(id);
    if (url) {
      URL.revokeObjectURL(url);
      attachmentSessionUrlsRef.current.delete(id);
    }
  };

  const openAttachmentPreview = (att: ChatAttachment) => {
    const sessionUrl = attachmentSessionUrlsRef.current.get(att.id);
    const url =
      sessionUrl ||
      (att.dataBase64 ? `data:${att.mimeType};base64,${att.dataBase64}` : att.previewUrl);
    if (!url) return;
    setPreviewAttachment({
      name: att.name,
      mimeType: att.mimeType,
      size: att.size,
      url,
    });
  };

  const handleSend = async (
    customText?: string,
    overrideModel?: ChatModelChoice,
    customAttachments?: ChatAttachment[]
  ) => {
    if (isDictating || isConnectingDictation) {
      stopOnlineDictation();
    }

    const rawText = (customText ?? input).trim();
    const attachmentsToSend = customAttachments ?? (customText ? [] : pendingAttachments);
    if ((!rawText && attachmentsToSend.length === 0) || isSending) return;

    const text =
      rawText ||
      (attachmentsToSend.length === 1
        ? `Analizza questo file: ${attachmentsToSend[0].name}`
        : `Analizza questi ${attachmentsToSend.length} file allegati.`);

    lastTurnRef.current = { text: rawText || text, attachments: attachmentsToSend };

    if (!customText && !customAttachments) {
      setInput('');
      setPendingAttachments([]);
    }
    setErrorMsg(null);
    setSwitchBannerMsg(null);
    setSuggestedMemory(null);
    setSuggestedAppHandoff(null);

    const targetChatId = activeChatId || undefined;
    const crossChatMemories = onGetCrossChatMemories
      ? onGetCrossChatMemories(text, targetChatId)
      : [];
    const {
      history: historySnapshot,
      conversationDigest,
      mergedMemories,
    } = buildChatRequestContext({
      activeMessages,
      personalMemories: brain.memories,
      crossChatMemories,
    });

    onAppendMessage({
      chatId: targetChatId,
      role: 'user',
      text: rawText,
      date: new Date().toISOString(),
      attachments: attachmentsToSend.length > 0 ? attachmentsToSend : undefined,
    });

    const assistantId = onAppendMessage({
      chatId: targetChatId,
      role: 'assistant',
      text: '',
      date: new Date().toISOString(),
    });

    setIsSending(true);
    let accumulated = '';
    let recalledForMsg: RecalledMemory[] = [];
    let activeSwitchNotice: string | undefined;

    try {
      const response = await sessionAiFetch('/api/chat', '/api/guest/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: text,
          preferredModel: overrideModel ?? preferredModel,
          autoSwitchOnError: autoSwitchOn503,
          attachments: attachmentsToSend.map((att) => ({
            name: att.name,
            mimeType: att.mimeType,
            dataBase64: att.dataBase64,
          })),
          history: historySnapshot,
          conversationDigest,
          identity: brain.identity,
          memories: mergedMemories,
          projects: brain.projects,
          tasks: brain.tasks,
        }),
      });

      if (!response.ok || !response.body) {
        const errBody = await response.json().catch(() => ({}));
        throw new Error(errBody.error || 'Server AI non raggiungibile.');
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const frames = buffer.split('\n\n');
        buffer = frames.pop() ?? '';

        for (const frame of frames) {
          const lines = frame.split('\n');
          let eventName = 'message';
          let dataRaw = '';
          for (const line of lines) {
            if (line.startsWith('event:')) eventName = line.slice(6).trim();
            if (line.startsWith('data:')) dataRaw += line.slice(5).trim();
          }
          if (!dataRaw) continue;
          const payload = JSON.parse(dataRaw);

          if (eventName === 'memory') {
            if (Array.isArray(payload.recalled)) {
              recalledForMsg = payload.recalled;
              onUpdateMessage(assistantId, { recalledMemories: recalledForMsg });
            }
            if (payload.newEmbeddings && typeof payload.newEmbeddings === 'object') {
              onCacheEmbeddings(payload.newEmbeddings);
            }
          } else if (eventName === 'switch_model') {
            const fromModel = typeof payload.from === 'string' ? payload.from : 'modello principale';
            const toModel =
              typeof payload.to === 'string' ? payload.to : 'gemini-3.1-flash-lite';
            activeSwitchNotice = `Switch automatico da ${fromModel} a ${toModel} (picco 503)`;
            setSwitchBannerMsg(
              `Picco temporaneo 503 su ${fromModel}: passaggio automatico a ${toModel} in corso...`
            );
            if (payload.resetPartial) {
              accumulated = '';
            }
            onUpdateMessage(assistantId, {
              text: accumulated,
              modelUsed: `${toModel} (switch auto 503)`,
              switchNotice: activeSwitchNotice,
              isError: false,
            });
          } else if (eventName === 'meta' && typeof payload.modelUsed === 'string') {
            const notice =
              typeof payload.switchedFrom === 'string'
                ? `Switch automatico da ${payload.switchedFrom} a ${payload.modelUsed} (picco 503)`
                : activeSwitchNotice;
            onUpdateMessage(assistantId, {
              modelUsed: payload.fallbackUsed
                ? `${payload.modelUsed} (alternativo)`
                : payload.modelUsed,
              ...(notice ? { switchNotice: notice } : {}),
              isError: false,
            });
          } else if (eventName === 'chunk' && typeof payload.text === 'string') {
            accumulated += payload.text;
            onUpdateMessage(assistantId, { text: accumulated, isError: false });
          } else if (
            eventName === 'tool_call' &&
            payload.name === 'publish_app_to_slot' &&
            payload.status === 'completed' &&
            typeof payload.url === 'string'
          ) {
            onUpdateMessage(assistantId, {
              publishedSlot: {
                slot: typeof payload.slot === 'string' ? payload.slot : 'android-test',
                url: payload.url,
                updatedAt: typeof payload.updatedAt === 'string' ? payload.updatedAt : undefined,
              },
            });
          } else if (eventName === 'memory_suggestion' && payload.text) {
            setSuggestedMemory({
              text: payload.text,
              category: payload.category || 'Personale',
            });
          } else if (eventName === 'error') {
            throw new Error(payload.error || 'Errore risposta AI.');
          }
        }
      }

      if (!accumulated.trim()) {
        onUpdateMessage(assistantId, {
          text: 'Non ho ricevuto testo dal modello. Riprova tra un momento.',
          isError: true,
        });
      } else {
        setSwitchBannerMsg(null);
        if (onLaunchAppBuilder && detectAppBuilderIntent(text)) {
          setSuggestedAppHandoff(
            buildHandoffFromCentralBrain({
              prompt: text,
              brain,
              assistantSummary: accumulated,
              sourceChatId: targetChatId,
              universalChatHits: onFindUniversalChatHits
                ? onFindUniversalChatHits(text, targetChatId)
                : undefined,
            })
          );
        }
        if (autoSpeak) {
          void speakText(assistantId, accumulated);
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Errore di connessione con NOVA.';
      setSwitchBannerMsg(null);
      setErrorMsg(msg);
      if (!accumulated) {
        onUpdateMessage(assistantId, {
          text: msg,
          isError: true,
        });
      }
    } finally {
      setIsSending(false);
    }
  };

  const retryAroundIndex = (assistantIndex: number, forceFallback = false) => {
    if (isSending) return;
    if (forceFallback) {
      setPreferredModel('gemini-3.1-flash-lite');
    }
    for (let i = assistantIndex - 1; i >= 0; i--) {
      const candidate = activeMessages[i];
      if (candidate.role === 'user' && (candidate.text.trim() || candidate.attachments?.length)) {
        const retryAttachments =
          lastTurnRef.current?.attachments?.length
            ? lastTurnRef.current.attachments
            : undefined;
        void handleSend(
          candidate.text || 'Analizza il file allegato.',
          forceFallback ? 'gemini-3.1-flash-lite' : undefined,
          retryAttachments
        );
        return;
      }
    }
  };

  const switchToFallbackAndRetry = () => {
    if (isSending || !lastTurnRef.current) return;
    setPreferredModel('gemini-3.1-flash-lite');
    void handleSend(
      lastTurnRef.current.text,
      'gemini-3.1-flash-lite',
      lastTurnRef.current.attachments
    );
  };

  const copySlotTestUrl = async (msgId: string, url: string) => {
    if (!url) return;
    const resolved = url.startsWith('/slots/') ? `${window.location.origin}${url}` : url;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(resolved);
      } else {
        throw new Error('Clipboard API non disponibile');
      }
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = resolved;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.focus();
      textarea.select();
      try {
        document.execCommand('copy');
      } finally {
        document.body.removeChild(textarea);
      }
    }
    setCopiedSlotMsgId(msgId);
    window.setTimeout(() => {
      setCopiedSlotMsgId((prev) => (prev === msgId ? null : prev));
    }, 2000);
  };

  const copyMessageText = async (msgId: string, text: string) => {
    if (!text) return;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        throw new Error('Clipboard API non disponibile');
      }
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = text;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.focus();
      textarea.select();
      try {
        document.execCommand('copy');
      } finally {
        document.body.removeChild(textarea);
      }
    }
    setCopiedMsgId(msgId);
    window.setTimeout(() => {
      setCopiedMsgId((prev) => (prev === msgId ? null : prev));
    }, 2000);
  };

  const acceptSuggestedMemory = async () => {
    if (!suggestedMemory) return;
    await onSaveMemory(suggestedMemory.text, suggestedMemory.category);
    setSuggestedMemory(null);
    setMemorySavedToast(true);
    setTimeout(() => setMemorySavedToast(false), 3000);
  };

  const is503Error = Boolean(errorMsg && (errorMsg.includes('503') || errorMsg.includes('picco')));

  return (
    <div className="space-y-6">
      {/* Workspace Header & Mode Segmented Control */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="min-w-0">
          <h2 className="text-2xl font-semibold text-[#EDF1FA] truncate">
            {activeSession?.title && activeSession.title !== 'Nuova chat'
              ? activeSession.title
              : `Conversazione con ${brain.identity.name}`}
          </h2>
          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm text-[#9BAAC4] tabular-nums">
            <span className="inline-flex items-center gap-1 text-[#CBD5E1]">
              <Clock className="h-3.5 w-3.5 text-[#8CA4FF]" />
              <span>
                Avviata alle {activeStartTime}
                {activeStartDate ? ` · ${activeStartDate}` : ''}
              </span>
            </span>
            <span aria-hidden="true">·</span>
            <span>Chat singola isolata</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          <button
            type="button"
            onClick={() => {
              if (isDictating || isConnectingDictation) stopOnlineDictation();
              if (liveVoice.status !== 'idle') liveVoice.stopSession();
              setMode('text');
              setErrorMsg(null);
              setSwitchBannerMsg(null);
              setSuggestedMemory(null);
              setSuggestedAppHandoff(null);
              setConfirmClear(false);
              setPendingAttachments([]);
              lastTurnRef.current = null;
              onNewChat();
            }}
            disabled={isSending}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#4F6DF5] px-3.5 py-2 text-xs sm:text-sm font-semibold text-white hover:bg-[#5F7BFF] transition-colors disabled:opacity-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <MessageSquarePlus className="h-4 w-4" />
            <span>Nuova chat</span>
          </button>

          <div className="inline-flex rounded-xl border border-white/10 bg-[#121826] p-1">
            <button
              type="button"
              onClick={() => {
                if (liveVoice.status !== 'idle') liveVoice.stopSession();
                setMode('text');
              }}
              className={`rounded-lg px-3.5 py-2 text-xs sm:text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                mode === 'text'
                  ? 'bg-[#4F6DF5] text-white'
                  : 'text-[#9BAAC4] hover:text-[#EDF1FA]'
              }`}
            >
              Chat Testuale
            </button>
            <button
              type="button"
              onClick={() => {
                stopOnlineDictation();
                setMode('live');
              }}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs sm:text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                mode === 'live'
                  ? 'bg-[#4F6DF5] text-white'
                  : 'text-[#9BAAC4] hover:text-[#EDF1FA]'
              }`}
            >
              <Radio className="h-3.5 w-3.5" />
              <span>Voce Dal Vivo</span>
            </button>
          </div>
        </div>
      </div>

      {mode === 'live' ? (
        /* Real-Time Bidirectional Voice Mode */
        <section className="rounded-2xl border border-white/10 bg-[#121826] p-6 sm:p-8 space-y-6">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-white/8 pb-5">
            <div>
              <h3 className="text-lg font-semibold text-[#EDF1FA]">
                Canale vocale bidirezionale in tempo reale
              </h3>
              <p className="mt-1 text-sm text-[#9BAAC4]">
                Parla liberamente in italiano con {brain.identity.name}. Puoi anche interrompere mentre risponde.
              </p>
            </div>

            <div className="flex items-center gap-3">
              <label htmlFor="live-voice-select" className="text-xs text-[#9BAAC4] whitespace-nowrap">
                Timbro voce:
              </label>
              <select
                id="live-voice-select"
                value={selectedVoice}
                onChange={(e) => setSelectedVoice(e.target.value as VoiceName)}
                disabled={liveVoice.status === 'active' || liveVoice.status === 'connecting'}
                className="rounded-lg border border-white/12 bg-[#0E1420] px-3 py-2 text-sm text-[#EDF1FA] focus:border-[#4F6DF5] focus:outline-none"
              >
                {VOICES.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-col items-center justify-center rounded-2xl border border-white/8 bg-[#0B0F19] px-6 py-10 text-center">
            <div
              className={`flex h-24 w-24 items-center justify-center rounded-full border transition-transform ${
                liveVoice.status === 'active'
                  ? liveVoice.isSpeaking
                    ? 'border-[#6382FF] bg-[#4F6DF5]/20 scale-105'
                    : 'border-emerald-500/50 bg-emerald-500/10'
                  : 'border-white/12 bg-[#121826]'
              }`}
            >
              {liveVoice.status === 'connecting' ? (
                <Loader2 className="h-9 w-9 animate-spin text-[#8CA4FF]" />
              ) : liveVoice.status === 'active' ? (
                <Radio className="h-9 w-9 text-[#8CA4FF]" />
              ) : (
                <Mic className="h-9 w-9 text-[#9BAAC4]" />
              )}
            </div>

            <p className="mt-4 text-base font-medium text-[#EDF1FA]">
              {liveVoice.status === 'idle' && 'Pronto per iniziare la conversazione vocale'}
              {liveVoice.status === 'connecting' && 'Connessione al canale audio in corso...'}
              {liveVoice.status === 'active' &&
                (liveVoice.isSpeaking
                  ? `${brain.identity.name} sta parlando...`
                  : 'In ascolto — parla al microfono')}
              {liveVoice.status === 'error' && 'Connessione vocale interrotta'}
            </p>

            {liveVoice.error && (
              <p className="mt-2 max-w-md text-sm text-red-400">{liveVoice.error}</p>
            )}

            <div className="mt-6 flex items-center gap-3">
              {liveVoice.status === 'active' || liveVoice.status === 'connecting' ? (
                <button
                  type="button"
                  onClick={liveVoice.stopSession}
                  className="inline-flex min-h-[48px] items-center gap-2 rounded-xl bg-red-600 px-6 py-3 text-sm font-semibold text-white hover:bg-red-500 transition-colors cursor-pointer"
                >
                  <PhoneOff className="h-4 w-4" />
                  <span>Termina chiamata vocale</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() =>
                    liveVoice.startSession(brain.identity, brain.memories, selectedVoice)
                  }
                  className="inline-flex min-h-[48px] items-center gap-2 rounded-xl bg-[#4F6DF5] px-6 py-3 text-sm font-semibold text-white hover:bg-[#5F7BFF] transition-colors cursor-pointer"
                >
                  <Mic className="h-4 w-4" />
                  <span>Avvia voce dal vivo</span>
                </button>
              )}
            </div>
          </div>

          <div className="space-y-3">
            <h4 className="text-sm font-medium text-[#CBD5E1]">Trascrizione in tempo reale</h4>
            {liveVoice.transcripts.length === 0 ? (
              <p className="rounded-xl border border-white/6 bg-[#0E1420] p-4 text-sm text-[#9BAAC4]">
                Le battute pronunciate appariranno qui automaticamente durante il dialogo vocale.
              </p>
            ) : (
              <div className="max-h-64 overflow-y-auto space-y-2.5 rounded-xl border border-white/8 bg-[#0E1420] p-4">
                {liveVoice.transcripts.map((t) => (
                  <div
                    key={t.id}
                    className={`rounded-xl px-4 py-2.5 text-sm ${
                      t.role === 'user'
                        ? 'ml-8 bg-[#1E2E54] text-[#EDF1FA]'
                        : 'mr-8 bg-[#151E30] text-[#CBD5E1]'
                    }`}
                  >
                    <span className="mr-2 text-xs font-semibold text-[#8CA4FF]">
                      {t.role === 'user' ? 'Tu:' : `${brain.identity.name}:`}
                    </span>
                    <span>{t.text}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      ) : (
        /* Text Chat + Online Dictation + Multimodal Attachments + Auto-Switch 503 */
        <section className="rounded-2xl border border-white/10 bg-[#121826] flex flex-col overflow-hidden">
          {/* Chat Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 border-b border-white/8 px-4 sm:px-6 py-3.5 bg-[#0F1522]">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  const next = !autoSpeak;
                  setAutoSpeak(next);
                  void onUpdateLocalPreferences?.({ autoSpeak: next });
                }}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                  autoSpeak
                    ? 'border-[#4F6DF5]/60 bg-[#4F6DF5]/15 text-[#CBD8FF]'
                    : 'border-white/10 bg-[#161E31] text-[#9BAAC4] hover:text-[#EDF1FA]'
                }`}
              >
                {autoSpeak ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
                <span>Voce auto: {autoSpeak ? 'Attiva' : 'Spenta'}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  const next = !autoSwitchOn503;
                  setAutoSwitchOn503(next);
                  void onUpdateLocalPreferences?.({ autoSwitchOn503: next });
                }}
                title="Passa automaticamente al modello alternativo quando il modello principale restituisce errore 503"
                className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                  autoSwitchOn503
                    ? 'border-emerald-500/45 bg-emerald-500/12 text-emerald-200'
                    : 'border-white/10 bg-[#161E31] text-[#9BAAC4] hover:text-[#EDF1FA]'
                }`}
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>Switch auto 503: {autoSwitchOn503 ? 'Attivo' : 'Spento'}</span>
              </button>

              <select
                aria-label="Seleziona voce"
                value={selectedVoice}
                onChange={(e) => setSelectedVoice(e.target.value as VoiceName)}
                className="rounded-lg border border-white/10 bg-[#161E31] px-2.5 py-1.5 text-xs text-[#CBD5E1] focus:border-[#4F6DF5] focus:outline-none"
              >
                {VOICES.map((v) => (
                  <option key={v.id} value={v.id}>
                    Voce {v.label}
                  </option>
                ))}
              </select>

              <select
                aria-label="Seleziona modello AI"
                value={preferredModel}
                onChange={(e) => {
                  const next = e.target.value as ChatModelChoice;
                  setPreferredModel(next);
                  void onUpdateLocalPreferences?.({ preferredModel: next });
                }}
                className="rounded-lg border border-white/10 bg-[#161E31] px-2.5 py-1.5 text-xs text-[#CBD5E1] focus:border-[#4F6DF5] focus:outline-none"
              >
                {CHAT_MODELS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex items-center gap-2">
              {activeSession && onTogglePinChat && (
                <button
                  type="button"
                  onClick={() => onTogglePinChat(activeSession.id)}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                    activeSession.pinned
                      ? 'border-amber-400/45 bg-amber-500/15 text-amber-200 hover:bg-amber-500/25'
                      : 'border-white/10 bg-[#161E31] text-[#CBD5E1] hover:border-[#4F6DF5]/50 hover:text-white'
                  }`}
                >
                  {activeSession.pinned ? (
                    <BookmarkCheck className="h-3.5 w-3.5" />
                  ) : (
                    <Bookmark className="h-3.5 w-3.5" />
                  )}
                  <span>{activeSession.pinned ? 'Memorizzata' : 'Memorizza chat'}</span>
                </button>
              )}

              {activeMessages.length > 0 && (
                <div>
                  {!confirmClear ? (
                    <button
                      type="button"
                      onClick={() => setConfirmClear(true)}
                      className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs text-[#9BAAC4] hover:bg-white/5 hover:text-red-300 transition-colors cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>Pulisci chat</span>
                    </button>
                  ) : (
                    <div className="inline-flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          onClearConversations();
                          setConfirmClear(false);
                          setErrorMsg(null);
                          lastTurnRef.current = null;
                        }}
                        className="rounded-lg bg-red-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-red-500 cursor-pointer"
                      >
                        Conferma
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmClear(false)}
                        className="rounded-lg border border-white/10 px-2.5 py-1 text-xs text-[#CBD5E1] hover:bg-white/5 cursor-pointer"
                      >
                        Annulla
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Messages Feed */}
          <div className="h-[440px] sm:h-[480px] overflow-y-auto p-4 sm:p-6 space-y-4">
            {activeMessages.length === 0 ? (
              <div className="flex h-full flex-col items-center justify-center text-center max-w-md mx-auto">
                <div className="mb-3 inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#161E31] px-3 py-1 text-xs text-[#CBD5E1] tabular-nums">
                  <Clock className="h-3.5 w-3.5 text-[#8CA4FF]" />
                  <span>Nuova chat · avviata alle {activeStartTime}</span>
                </div>
                <p className="text-base font-medium text-[#EDF1FA]">
                  Pronto ad ascoltarti.
                </p>
                <p className="mt-1.5 text-sm text-[#9BAAC4]">
                  Scrivi, usa la dettatura online o allega PDF, PNG e JPEG. {brain.identity.name} recupererà automaticamente i ricordi pertinenti dalla tua memoria personale.
                </p>
                <div className="mt-5 flex flex-wrap justify-center gap-2">
                  {[
                    'Aiutami a pianificare la giornata',
                    'Quali progetti ho attivi adesso?',
                    'Ricordati che preferisco interfacce essenziali',
                  ].map((sample) => (
                    <button
                      key={sample}
                      type="button"
                      onClick={() => void handleSend(sample)}
                      className="rounded-lg border border-white/10 bg-[#161E31] px-3 py-2 text-xs text-[#CBD5E1] hover:border-[#4F6DF5]/50 hover:text-white transition-colors cursor-pointer"
                    >
                      {sample}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              activeMessages.map((msg, index) => {
                const msgId = msg.id || String(index);
                const isUser = msg.role === 'user';
                const isFocused = Boolean(focusMessageId && msgId === focusMessageId);
                return (
                  <div
                    key={msgId}
                    ref={(el) => {
                      msgRefs.current[msgId] = el;
                    }}
                    className={`flex flex-col ${isUser ? 'items-end' : 'items-start'}`}
                  >
                    {!isUser && msg.recalledMemories && msg.recalledMemories.length > 0 && (
                      <div className="mb-1.5 max-w-[90%] text-xs text-[#8CA4FF]">
                        Ricordi richiamati: {msg.recalledMemories.map((r) => r.text).join(' · ')}
                      </div>
                    )}
                    {!isUser && msg.switchNotice && (
                      <div className="mb-1.5 inline-flex items-center gap-1.5 rounded-lg border border-emerald-500/30 bg-emerald-950/35 px-2.5 py-1 text-[11px] text-emerald-200">
                        <RefreshCw className="h-3 w-3 shrink-0" />
                        <span>{msg.switchNotice}</span>
                      </div>
                    )}
                    <div
                      className={`max-w-[90%] sm:max-w-[78%] rounded-2xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap break-words ${
                        isUser
                          ? 'bg-[#354C92] text-white'
                          : msg.isError
                            ? 'border border-amber-500/35 bg-amber-950/25 text-amber-100'
                            : 'border border-white/8 bg-[#182135] text-[#EDF1FA]'
                      } ${isFocused ? 'ring-2 ring-[#6382FF]' : ''}`}
                    >
                      {msg.attachments && msg.attachments.length > 0 && (
                        <div className="mb-2.5 flex flex-wrap gap-2.5">
                          {msg.attachments.map((att) => {
                            const canPreview = Boolean(
                              attachmentSessionUrlsRef.current.get(att.id) ||
                                att.dataBase64 ||
                                att.previewUrl
                            );
                            if (att.mimeType === 'application/pdf') {
                              return (
                                <div
                                  key={att.id}
                                  className="flex items-center gap-2.5 rounded-xl border border-white/15 bg-black/25 px-3 py-2 text-xs text-white"
                                >
                                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-rose-500/20 text-rose-300">
                                    <FileText className="h-4 w-4" />
                                  </div>
                                  <div className="min-w-0 max-w-[170px]">
                                    <p className="truncate font-medium">{att.name}</p>
                                    <p className="text-[10px] text-white/70 tabular-nums">
                                      PDF · {formatBytes(att.size)}
                                    </p>
                                  </div>
                                  {canPreview && (
                                    <button
                                      type="button"
                                      onClick={() => openAttachmentPreview(att)}
                                      className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/10 px-2 py-1 text-[11px] font-medium text-white hover:bg-white/20 cursor-pointer"
                                    >
                                      <Eye className="h-3 w-3" />
                                      <span>Anteprima</span>
                                    </button>
                                  )}
                                </div>
                              );
                            }

                            return (
                              <div
                                key={att.id}
                                className="group overflow-hidden rounded-xl border border-white/15 bg-black/25"
                              >
                                {att.previewUrl ? (
                                  <button
                                    type="button"
                                    onClick={() => openAttachmentPreview(att)}
                                    className="block text-left cursor-pointer"
                                    title={`Apri anteprima di ${att.name}`}
                                  >
                                    <img
                                      src={att.previewUrl}
                                      alt={att.name}
                                      className="max-h-44 max-w-[230px] object-cover transition-transform group-hover:scale-[1.02]"
                                    />
                                    <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 text-[10px] text-white/80">
                                      <span className="truncate max-w-[150px]">{att.name}</span>
                                      <span className="tabular-nums shrink-0">{formatBytes(att.size)}</span>
                                    </div>
                                  </button>
                                ) : (
                                  <div className="flex items-center gap-2 px-2.5 py-1.5 text-xs text-white">
                                    <ImageIcon className="h-4 w-4 shrink-0 text-sky-300" />
                                    <span className="max-w-[180px] truncate">{att.name}</span>
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                      {msg.text ? (
                        <LinkifiedText text={msg.text} />
                      ) : msg.attachments && msg.attachments.length > 0 ? (
                        ''
                      ) : isSending && index === activeMessages.length - 1 ? (
                        'Sto elaborando...'
                      ) : (
                        ''
                      )}

                      {!isUser && msg.publishedSlot && (
                        <div className="mt-3 rounded-xl border border-emerald-500/35 bg-emerald-950/25 p-3 text-xs space-y-2">
                          <div className="flex items-center justify-between gap-2 text-emerald-100">
                            <span className="inline-flex items-center gap-1.5 font-semibold">
                              <Smartphone className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                              <span>App pronta sullo slot «{msg.publishedSlot.slot}»</span>
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <a
                              href={
                                msg.publishedSlot.url.startsWith('/slots/')
                                  ? apiUrl(msg.publishedSlot.url)
                                  : msg.publishedSlot.url
                              }
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 transition-colors"
                            >
                              <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                              <span>Apri app di test</span>
                            </a>
                            <button
                              type="button"
                              onClick={() => void copySlotTestUrl(msgId, msg.publishedSlot!.url)}
                              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-white/15 bg-[#161E31] px-3 py-1.5 text-xs font-medium text-[#EDF1FA] hover:bg-[#1E2942] transition-colors cursor-pointer"
                            >
                              {copiedSlotMsgId === msgId ? (
                                <>
                                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                                  <span className="text-emerald-300">Link copiato</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="h-3.5 w-3.5 text-[#8CA4FF]" />
                                  <span>Copia link test</span>
                                </>
                              )}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-2.5 px-1 text-[11px] text-[#7D8DA8] tabular-nums">
                      <span>{isUser ? 'Tu' : brain.identity.name}</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {new Date(msg.date).toLocaleTimeString('it-IT', {
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </span>
                      {!isUser && msg.modelUsed && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{msg.modelUsed}</span>
                        </>
                      )}
                      {!isUser && msg.text && (
                        <>
                          <span aria-hidden="true">·</span>
                          <button
                            type="button"
                            onClick={() => void copyMessageText(msgId, msg.text)}
                            className="inline-flex items-center gap-1 text-[#CBD5E1] hover:text-white transition-colors cursor-pointer"
                            title="Copia questa risposta"
                          >
                            {copiedMsgId === msgId ? (
                              <Check className="h-3.5 w-3.5 text-emerald-400" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                            <span className={copiedMsgId === msgId ? 'text-emerald-300' : ''}>
                              {copiedMsgId === msgId ? 'Copiato' : 'Copia'}
                            </span>
                          </button>

                          <span aria-hidden="true">·</span>
                          <button
                            type="button"
                            onClick={() => void speakText(msgId, msg.text)}
                            className="inline-flex items-center gap-1 text-[#8CA4FF] hover:text-white transition-colors cursor-pointer"
                          >
                            <Volume2 className="h-3.5 w-3.5" />
                            <span>{speakingMsgId === msgId ? 'Ferma audio' : 'Ascolta'}</span>
                          </button>

                          {onLaunchAppBuilder &&
                            index > 0 &&
                            activeMessages[index - 1]?.role === 'user' &&
                            detectAppBuilderIntent(activeMessages[index - 1].text) && (
                              <>
                                <span aria-hidden="true">·</span>
                                <button
                                  type="button"
                                  onClick={() =>
                                    onLaunchAppBuilder(
                                      buildHandoffFromCentralBrain({
                                        prompt: activeMessages[index - 1].text,
                                        brain,
                                        assistantSummary: msg.text,
                                        sourceChatId: activeChatId || undefined,
                                        universalChatHits: onFindUniversalChatHits
                                          ? onFindUniversalChatHits(
                                              activeMessages[index - 1].text,
                                              activeChatId || undefined
                                            )
                                          : undefined,
                                      })
                                    )
                                  }
                                  className="inline-flex items-center gap-1 text-emerald-300 hover:text-white transition-colors cursor-pointer"
                                >
                                  <Layers className="h-3.5 w-3.5" />
                                  <span>Avvia in CREA LA MIA APP</span>
                                </button>
                              </>
                            )}
                        </>
                      )}
                      {!isUser && msg.isError && (
                        <>
                          <span aria-hidden="true">·</span>
                          <button
                            type="button"
                            onClick={() => retryAroundIndex(index, false)}
                            disabled={isSending}
                            className="inline-flex items-center gap-1 font-medium text-amber-300 hover:text-white transition-colors cursor-pointer"
                          >
                            <RotateCcw className="h-3.5 w-3.5" />
                            <span>Riprova</span>
                          </button>
                          <span aria-hidden="true">·</span>
                          <button
                            type="button"
                            onClick={() => retryAroundIndex(index, true)}
                            disabled={isSending}
                            className="inline-flex items-center gap-1 font-medium text-emerald-300 hover:text-white transition-colors cursor-pointer"
                          >
                            <RefreshCw className="h-3.5 w-3.5" />
                            <span>Usa Flash Lite</span>
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })
            )}
            <div ref={chatEndRef} />
          </div>

          {/* Smart Memory Auto-Suggestion Bar */}
          {suggestedMemory && (
            <div className="mx-4 sm:mx-6 mb-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-[#4F6DF5]/40 bg-[#18233E] px-4 py-3">
              <div className="flex items-start gap-2.5 text-sm">
                <BookmarkPlus className="mt-0.5 h-4 w-4 shrink-0 text-[#8CA4FF]" />
                <div>
                  <p className="font-medium text-[#EDF1FA]">Nuova informazione rilevata</p>
                  <p className="text-xs text-[#CBD5E1]">
                    {suggestedMemory.category} · {suggestedMemory.text}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void acceptSuggestedMemory()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#4F6DF5] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#5F7BFF] cursor-pointer"
                >
                  <Check className="h-3.5 w-3.5" />
                  <span>Salva in memoria</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSuggestedMemory(null)}
                  className="rounded-lg p-1.5 text-[#9BAAC4] hover:bg-white/5 hover:text-white cursor-pointer"
                  aria-label="Ignora suggerimento"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
          )}

          {suggestedAppHandoff && onLaunchAppBuilder && (
            <div className="mx-4 sm:mx-6 mb-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-emerald-500/35 bg-[#122625] px-4 py-3">
              <div className="flex items-start gap-2.5 text-sm">
                <Layers className="mt-0.5 h-4 w-4 shrink-0 text-emerald-300" />
                <div>
                  <p className="font-medium text-[#EDF1FA]">
                    Pronto a costruire questa applicazione in CREA LA MIA APP
                  </p>
                  <p className="text-xs text-[#CBD5E1] line-clamp-2">
                    Contesto trasferito: {suggestedAppHandoff.prompt}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    onLaunchAppBuilder(suggestedAppHandoff);
                    setSuggestedAppHandoff(null);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 cursor-pointer"
                >
                  <Layers className="h-3.5 w-3.5" />
                  <span>Avvia in CREA LA MIA APP</span>
                </button>
                <button
                  type="button"
                  onClick={() => setSuggestedAppHandoff(null)}
                  className="rounded-lg p-1.5 text-[#9BAAC4] hover:bg-white/5 hover:text-white cursor-pointer"
                  aria-label="Chiudi suggerimento app"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
          )}

          {memorySavedToast && (
            <div className="mx-4 sm:mx-6 mb-3 rounded-xl border border-emerald-500/30 bg-emerald-950/40 px-4 py-2 text-xs text-emerald-200">
              Informazione salvata e indicizzata nella memoria semantica di {brain.identity.name}.
            </div>
          )}

          {switchBannerMsg && (
            <div className="mx-4 sm:mx-6 mb-3 flex items-center gap-2 rounded-xl border border-emerald-500/35 bg-emerald-950/35 px-4 py-2 text-xs text-emerald-200">
              <RefreshCw className="h-3.5 w-3.5 animate-spin shrink-0" />
              <span>{switchBannerMsg}</span>
            </div>
          )}

          {errorMsg && (
            <div className="mx-4 sm:mx-6 mb-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-xl border border-red-500/30 bg-red-950/40 px-4 py-2.5 text-xs text-red-200">
              <span>{errorMsg}</span>
              {is503Error && lastTurnRef.current && (
                <button
                  type="button"
                  onClick={switchToFallbackAndRetry}
                  disabled={isSending}
                  className="inline-flex items-center gap-1.5 self-start sm:self-auto rounded-lg border border-emerald-400/40 bg-emerald-500/20 px-3 py-1.5 text-xs font-semibold text-emerald-100 hover:bg-emerald-500/30 cursor-pointer shrink-0"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>Passa a Flash Lite e rispondi</span>
                </button>
              )}
            </div>
          )}

          {/* Composer */}
          <div
            className={`border-t border-white/8 bg-[#0E1420] p-3 sm:p-4 transition-colors ${
              isDraggingFiles ? 'bg-[#17233B] ring-1 ring-inset ring-[#4F6DF5]/60' : ''
            }`}
            onDragOver={(e) => {
              e.preventDefault();
              setIsDraggingFiles(true);
            }}
            onDragLeave={() => setIsDraggingFiles(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDraggingFiles(false);
              void handleFilesSelected(e.dataTransfer.files);
            }}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept="application/pdf,image/png,image/jpeg,.pdf,.png,.jpg,.jpeg"
              multiple
              className="hidden"
              onChange={(e) => {
                void handleFilesSelected(e.target.files);
                e.target.value = '';
              }}
            />

            {isLoadingFiles && (
              <div className="mb-2.5 flex items-center gap-2 text-xs text-[#8CA4FF]">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>Caricamento e preparazione anteprima file...</span>
              </div>
            )}

            {pendingAttachments.length > 0 && (
              <div className="mb-2.5 flex flex-wrap gap-2">
                {pendingAttachments.map((att) => (
                  <div
                    key={att.id}
                    className="inline-flex items-center gap-2 rounded-xl border border-white/12 bg-[#141D2F] px-2.5 py-1.5 text-xs text-[#EDF1FA]"
                  >
                    <button
                      type="button"
                      onClick={() => openAttachmentPreview(att)}
                      className="inline-flex items-center gap-2 text-left hover:opacity-90 cursor-pointer"
                      title={`Anteprima ${att.name}`}
                    >
                      {att.mimeType === 'application/pdf' ? (
                        <FileText className="h-5 w-5 shrink-0 text-rose-400" />
                      ) : att.previewUrl ? (
                        <img
                          src={att.previewUrl}
                          alt={att.name}
                          className="h-8 w-8 rounded-md object-cover shrink-0 border border-white/10"
                        />
                      ) : (
                        <ImageIcon className="h-5 w-5 shrink-0 text-sky-400" />
                      )}
                      <div className="min-w-0 max-w-[160px]">
                        <p className="truncate font-medium">{att.name}</p>
                        <p className="text-[10px] text-[#9BAAC4] tabular-nums">
                          {att.mimeType === 'application/pdf'
                            ? 'PDF'
                            : att.mimeType === 'image/png'
                              ? 'PNG'
                              : 'JPEG'}{' '}
                          · {formatBytes(att.size)}
                        </p>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => removePendingAttachment(att.id)}
                      className="rounded-md p-1 text-[#9BAAC4] hover:bg-white/10 hover:text-white cursor-pointer"
                      aria-label={`Rimuovi ${att.name}`}
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {(isConnectingDictation || isDictating || isFinalizingDictation) && (
              <div className="mb-2.5 flex items-center justify-between gap-3 rounded-xl border border-[#4F6DF5]/45 bg-[#152038] px-3.5 py-2">
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  <span
                    className={`h-2.5 w-2.5 rounded-full shrink-0 ${
                      isConnectingDictation || isFinalizingDictation
                        ? 'bg-amber-400 animate-pulse'
                        : 'bg-emerald-400 animate-pulse'
                    }`}
                  />
                  <div className="min-w-0 flex-1 space-y-1">
                    <span className="block text-xs font-medium text-[#EDF1FA] truncate">
                      {isConnectingDictation
                        ? 'Connessione alla dettatura vocale...'
                        : isFinalizingDictation
                          ? 'Trascrizione finale in corso...'
                          : dictationEngineLabel === 'live'
                            ? 'Dettatura AI in tempo reale — parla ora'
                            : dictationEngineLabel === 'recorder'
                              ? 'Registrazione vocale AI attiva — parla ora'
                              : 'Dettatura vocale dispositivo attiva — parla ora'}
                    </span>
                    {isDictating &&
                      (dictationEngineLabel === 'live' || dictationEngineLabel === 'recorder') && (
                        <div className="h-1 w-full max-w-[180px] overflow-hidden rounded-full bg-white/10">
                          <div
                            className="h-full rounded-full bg-emerald-400 transition-all duration-100"
                            style={{ width: `${Math.max(8, Math.round(dictationLevel * 100))}%` }}
                          />
                        </div>
                      )}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => stopOnlineDictation(isFinalizingDictation)}
                  className="shrink-0 rounded-lg border border-white/15 bg-[#1C2845] px-2.5 py-1 text-xs font-medium text-[#EDF1FA] hover:bg-[#25365D] cursor-pointer"
                >
                  {isFinalizingDictation ? 'Chiudi' : 'Ferma dettatura'}
                </button>
              </div>
            )}

            <div className="flex items-end gap-2">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={isSending || isLoadingFiles || pendingAttachments.length >= MAX_CHAT_ATTACHMENTS}
                title="Allega PDF, PNG o JPEG"
                aria-label="Allega file PDF, PNG o JPEG"
                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border border-white/12 bg-[#161E31] px-3 text-[#CBD5E1] transition-colors hover:bg-[#1E2942] hover:text-white disabled:opacity-50 cursor-pointer shrink-0"
              >
                {isLoadingFiles ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Paperclip className="h-4 w-4" />
                )}
              </button>

              <textarea
                rows={1}
                value={input}
                onChange={(e) => {
                  const next = e.target.value;
                  if (isDictating) {
                    dictBaseInputRef.current = next;
                    dictFinalizedRef.current = '';
                    dictInterimRef.current = '';
                  }
                  setInput(next);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void handleSend();
                  }
                }}
                placeholder={`Scrivi o detta a ${brain.identity.name}...`}
                className="min-h-[44px] max-h-36 flex-1 resize-y rounded-xl border border-white/12 bg-[#141D2F] px-4 py-2.5 text-sm text-[#EDF1FA] placeholder:text-[#64748B] focus:border-[#4F6DF5] focus:outline-none"
              />

              <button
                type="button"
                onClick={() => void startOnlineDictation()}
                title={isDictating ? 'Ferma dettatura online' : 'Attiva dettatura online'}
                aria-label={isDictating ? 'Ferma dettatura online' : 'Attiva dettatura online'}
                className={`min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl border px-3 transition-colors cursor-pointer shrink-0 ${
                  isDictating
                    ? 'border-emerald-400/60 bg-emerald-500/20 text-emerald-300'
                    : isConnectingDictation
                      ? 'border-[#4F6DF5]/60 bg-[#4F6DF5]/20 text-[#8CA4FF]'
                      : 'border-white/12 bg-[#161E31] text-[#CBD5E1] hover:bg-[#1E2942]'
                }`}
              >
                {isConnectingDictation ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : isDictating ? (
                  <MicOff className="h-4 w-4" />
                ) : (
                  <Mic className="h-4 w-4" />
                )}
              </button>

              <button
                type="button"
                onClick={() => void handleSend()}
                disabled={isSending || (!input.trim() && pendingAttachments.length === 0)}
                className="min-h-[44px] inline-flex items-center gap-2 rounded-xl bg-[#4F6DF5] px-4 sm:px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#5F7BFF] disabled:opacity-50 cursor-pointer whitespace-nowrap shrink-0"
              >
                {isSending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Send className="h-4 w-4" />
                )}
                <span className="hidden sm:inline">Invia</span>
              </button>
            </div>
          </div>
        </section>
      )}

      {/* Fullscreen Portal Preview Modal for PDF / PNG / JPEG attachments */}
      {previewAttachment &&
        createPortal(
          <div
            className="fixed inset-0 z-[100] flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
            role="dialog"
            aria-modal="true"
            aria-label={`Anteprima di ${previewAttachment.name}`}
            onClick={() => setPreviewAttachment(null)}
          >
            <div
              className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-white/15 bg-[#0E1420] shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-3 border-b border-white/10 px-4 py-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-[#EDF1FA]">
                    {previewAttachment.name}
                  </p>
                  <p className="text-xs text-[#9BAAC4] tabular-nums">
                    {previewAttachment.mimeType} · {formatBytes(previewAttachment.size)}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setPreviewAttachment(null)}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-white/12 bg-[#161E31] px-3 py-1.5 text-xs font-medium text-[#EDF1FA] hover:bg-[#1E2942] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                  <span>Chiudi</span>
                </button>
              </div>

              <div className="flex-1 overflow-auto bg-[#090D16] p-3 flex items-center justify-center">
                {previewAttachment.mimeType === 'application/pdf' ? (
                  <iframe
                    src={previewAttachment.url}
                    title={previewAttachment.name}
                    className="h-[72vh] w-full rounded-lg border border-white/10 bg-white"
                  />
                ) : (
                  <img
                    src={previewAttachment.url}
                    alt={previewAttachment.name}
                    className="max-h-[75vh] max-w-full rounded-lg object-contain"
                  />
                )}
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};
