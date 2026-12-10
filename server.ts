import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import {
  GoogleGenAI,
  Modality,
  ThinkingLevel,
  Type,
  type Content,
  type FunctionCall,
  type FunctionDeclaration,
  type LiveServerMessage,
  type Part,
} from '@google/genai';
import {
  createAuthGuards,
  extractBearerToken,
  registerAuthAndAdminRoutes,
  type AuthMiddlewareDeps,
} from './firebase-auth-middleware.ts';
import {
  collectRepositoryFilesForNovaAndroid,
  registerGithubProvisioningRoutes,
  resolveGithubAccessTokenFromSessionHeader,
} from './github-oauth-service.ts';
import {
  normalizeGithubRepoSlug,
  registerUpdateReleaseRoutes,
} from './update-release-service.ts';
import {
  UsageAnalyticsStore,
  extractUsageTokens,
  registerUsageAnalyticsRoutes,
} from './usage-analytics-service.ts';
import {
  registerGuestSessionRoutes,
  requireGuestAccess,
  verifyAndConsumeGuestWsAccess,
} from './guest-access-middleware.ts';
import {
  buildNovaVersionPublicPayload,
  readVersionManifest,
} from './version-service.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === 'production';

function getAiClient(apiVersion?: 'v1' | 'v1beta' | 'v1alpha'): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY non configurata sul server.');
  }
  return new GoogleGenAI({
    apiKey,
    ...(apiVersion ? { apiVersion } : {}),
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function cosineSimilarity(a: number[], b: number[]): number {
  if (!a.length || !b.length || a.length !== b.length) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

const PRIMARY_TEXT_MODEL = 'gemini-4-hydrogen';
const FALLBACK_TEXT_MODEL = 'gemini-3.1-flash-lite';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isTransientModelError(err: unknown): boolean {
  const raw = err instanceof Error ? err.message : String(err);
  return (
    raw.includes('503') ||
    raw.includes('UNAVAILABLE') ||
    raw.includes('high demand') ||
    raw.includes('overloaded') ||
    raw.includes('Service Unavailable') ||
    raw.includes('DEADLINE_EXCEEDED') ||
    raw.includes('429') ||
    raw.includes('RESOURCE_EXHAUSTED')
  );
}

function isModelNotFoundError(err: unknown): boolean {
  const raw = err instanceof Error ? err.message : String(err);
  return raw.includes('NOT_FOUND') || raw.includes('404');
}

function encodePcm16ChunksToWavBase64(chunks: Buffer[], sampleRate = 16000): string {
  const pcmData = Buffer.concat(chunks);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcmData.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16); // PCM chunk size
  header.writeUInt16LE(1, 20); // PCM format
  header.writeUInt16LE(1, 22); // mono
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32); // block align
  header.writeUInt16LE(16, 34); // bits per sample
  header.write('data', 36);
  header.writeUInt32LE(pcmData.length, 40);
  return Buffer.concat([header, pcmData]).toString('base64');
}

function computePcm16Rms(pcmBuf: Buffer): number {
  const sampleCount = Math.floor(pcmBuf.length / 2);
  if (sampleCount === 0) return 0;
  let sumSquares = 0;
  for (let i = 0; i < sampleCount; i++) {
    const sample = pcmBuf.readInt16LE(i * 2) / 32768;
    sumSquares += sample * sample;
  }
  return Math.sqrt(sumSquares / sampleCount);
}

async function runModelWithRetryAndFallback<T>(
  candidates: string[],
  runner: (model: string) => Promise<T>,
  allowNotFoundFallback = false
): Promise<{ result: T; modelUsed: string; fallbackUsed: boolean }> {
  let lastError: unknown;
  for (let mIdx = 0; mIdx < candidates.length; mIdx++) {
    const model = candidates[mIdx];
    const maxAttempts = mIdx === 0 ? 2 : 2;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const result = await runner(model);
        return {
          result,
          modelUsed: model,
          fallbackUsed: mIdx > 0,
        };
      } catch (err) {
        lastError = err;
        if (allowNotFoundFallback && isModelNotFoundError(err)) {
          break;
        }
        if (!isTransientModelError(err)) {
          throw err;
        }
        if (attempt < maxAttempts) {
          await sleep(550 * attempt);
        }
      }
    }
  }
  throw lastError;
}

function formatGeminiError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes('GEMINI_API_KEY')) {
    return {
      status: 500,
      message: 'Chiave API non configurata sul server. Verifica il pannello Settings > Secrets.',
    };
  }
  if (raw.includes('PERMISSION_DENIED') || raw.includes('403') || raw.includes('API_KEY_INVALID')) {
    return {
      status: 403,
      message: 'Chiave API non valida o permessi insufficienti. Verifica in Settings > Secrets.',
    };
  }
  if (
    raw.includes('503') ||
    raw.includes('UNAVAILABLE') ||
    raw.includes('high demand') ||
    raw.includes('Service Unavailable')
  ) {
    return {
      status: 503,
      message:
        'I server del modello AI hanno un picco temporaneo di richieste (503). Riprova tra qualche secondo oppure seleziona il modello alternativo "Gemini 3.1 Flash Lite" sopra la chat.',
    };
  }
  if (raw.includes('RESOURCE_EXHAUSTED') || raw.includes('429')) {
    return {
      status: 429,
      message: 'Limite di richieste momentaneamente raggiunto. Riprova tra qualche istante.',
    };
  }
  if (raw.includes('NOT_FOUND') || raw.includes('404')) {
    return {
      status: 404,
      message: 'Modello AI richiesto non disponibile al momento. Prova con il selettore alternativo.',
    };
  }
  if (raw.trim().startsWith('{')) {
    return {
      status: 500,
      message: 'Errore temporaneo del servizio AI. Premi "Riprova" tra pochi secondi.',
    };
  }
  return {
    status: 500,
    message: raw || 'Errore imprevisto durante la comunicazione con il modello AI.',
  };
}

interface MemoryInput {
  id: string;
  text: string;
  date?: string;
  category?: string;
  embedding?: number[];
}

interface IdentityInput {
  name?: string;
  personality?: string;
  voiceName?: string;
}

interface ProjectInput {
  name: string;
  description?: string;
  status?: string;
}

interface TaskInput {
  text: string;
  done?: boolean;
}

interface ChatHistoryItem {
  role: 'user' | 'assistant';
  text: string;
}

const ITALIAN_STOPWORDS = new Set([
  'che', 'chi', 'cui', 'non', 'per', 'con', 'tra', 'fra', 'una', 'uno', 'gli',
  'del', 'dei', 'nel', 'sul', 'dal', 'alla', 'alle', 'dalla', 'nella', 'sulla',
  'come', 'cosa', 'dove', 'quando', 'perche', 'quindi', 'allora', 'anche', 'solo',
  'puoi', 'sono', 'siamo', 'hanno', 'avere', 'fare', 'questo', 'questa', 'questi',
  'queste', 'quello', 'quella', 'ciao', 'grazie', 'nova',
]);

export function normalizeMemoryKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/\[[^\]]+\]/g, ' ')
    .replace(/[^a-zàèéìòù0-9]+/gi, ' ')
    .trim()
    .slice(0, 180);
}

export function extractSignificantItalianTokens(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-zàèéìòù0-9_]+/i)
    .filter((w) => w.length >= 3 && !ITALIAN_STOPWORDS.has(w));
}

export function sanitizeChatHistory(
  rawHistory: unknown,
  maxItems = 24
): Array<{ role: 'user' | 'model'; text: string }> {
  if (!Array.isArray(rawHistory)) return [];
  const cleaned: Array<{ role: 'user' | 'model'; text: string }> = [];

  for (const item of rawHistory) {
    if (!item || typeof item !== 'object') continue;
    const rawRole = (item as { role?: unknown }).role;
    const rawText = (item as { text?: unknown }).text;
    if (typeof rawText !== 'string') continue;
    const text = rawText.trim();
    if (!text) continue;
    const role: 'user' | 'model' = rawRole === 'user' ? 'user' : 'model';

    // Skip client placeholder/error bubbles from polluting reasoning context
    if (
      role === 'model' &&
      (text === 'Non ho ricevuto testo dal modello. Riprova tra un momento.' ||
        text.startsWith('Errore: '))
    ) {
      continue;
    }

    const prev = cleaned[cleaned.length - 1];
    if (prev && prev.role === role) {
      if (prev.text === text) {
        continue;
      }
      prev.text = `${prev.text}\n${text}`;
      continue;
    }

    cleaned.push({ role, text });
  }

  return cleaned.slice(-maxItems);
}

async function retrieveRelevantMemories(
  ai: GoogleGenAI,
  query: string,
  memories: MemoryInput[]
): Promise<{
  recalled: Array<{ id: string; text: string; score: number; category?: string }>;
  newEmbeddings: Record<string, number[]>;
  embedTokens: { promptTokens: number; completionTokens: number; totalTokens: number };
}> {
  if (!memories.length) {
    return {
      recalled: [],
      newEmbeddings: {},
      embedTokens: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
    };
  }

  // Deduplicate memories by normalized text while keeping higher-signal personal entries first
  const seenKeys = new Set<string>();
  const uniqueMemories: MemoryInput[] = [];
  for (const m of memories) {
    if (!m || typeof m.text !== 'string' || !m.text.trim()) continue;
    const key = normalizeMemoryKey(m.text);
    if (!key || seenKeys.has(key)) continue;
    seenKeys.add(key);
    uniqueMemories.push(m);
  }

  if (!uniqueMemories.length) {
    return {
      recalled: [],
      newEmbeddings: {},
      embedTokens: { promptTokens: 0, completionTokens: 0, totalTokens: 0 },
    };
  }

  const newEmbeddings: Record<string, number[]> = {};
  const missing = uniqueMemories
    .filter((m) => !Array.isArray(m.embedding) || m.embedding.length === 0)
    .slice(0, 15);
  let queryVec: number[] = [];
  let embedPromptChars = query.length;
  for (const m of missing) {
    embedPromptChars += m.text.length;
  }
  let embedUsageAcc = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };

  try {
    const [queryEmbedResp, ...missingEmbedResps] = await Promise.all([
      ai.models.embedContent({
        model: 'gemini-embedding-2',
        contents: query,
      }),
      ...missing.map((m) =>
        ai.models.embedContent({
          model: 'gemini-embedding-2',
          contents: m.text,
        })
      ),
    ]);

    queryVec = queryEmbedResp.embeddings?.[0]?.values ?? [];
    embedUsageAcc = extractUsageTokens(
      (queryEmbedResp as { usageMetadata?: unknown }).usageMetadata,
      embedPromptChars,
      0
    );

    for (let i = 0; i < missing.length; i++) {
      const vec = missingEmbedResps[i]?.embeddings?.[0]?.values;
      if (vec && vec.length > 0) {
        newEmbeddings[missing[i].id] = vec;
        missing[i].embedding = vec;
      }
    }
  } catch {
    // Graceful degradation to keyword matching if embeddings service hits 503
    queryVec = [];
    embedUsageAcc = { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
  }

  const queryWords = extractSignificantItalianTokens(query);
  const scored = uniqueMemories
    .map((m) => {
      const vec = m.embedding ?? newEmbeddings[m.id];
      const semantic = vec && queryVec.length ? cosineSimilarity(queryVec, vec) : 0;
      const memLower = m.text.toLowerCase();
      const keywordHits = queryWords.filter((w) => memLower.includes(w)).length;
      const keywordBoost = queryWords.length ? (keywordHits / queryWords.length) * 0.2 : 0;
      return {
        id: m.id,
        text: m.text,
        category: m.category,
        score: Math.min(1, Number((semantic + keywordBoost).toFixed(4))),
      };
    })
    .sort((a, b) => b.score - a.score);

  const isUniversal = (cat?: string) => Boolean(cat && cat.startsWith('Memoria Universale'));
  const relevantPersonal = scored.filter((s) => !isUniversal(s.category) && s.score >= 0.32).slice(0, 5);
  const relevantCrossChat = scored.filter((s) => isUniversal(s.category) && s.score >= 0.32).slice(0, 4);

  let recalled = [...relevantPersonal, ...relevantCrossChat].sort((a, b) => b.score - a.score).slice(0, 8);
  if (recalled.length === 0) {
    recalled = scored.slice(0, 3);
  }

  return { recalled, newEmbeddings, embedTokens: embedUsageAcc };
}

const SLOTS_ROOT_DIR = path.resolve(__dirname, 'data', 'test-slots');
const MAX_SLOT_HTML_BYTES = 2 * 1024 * 1024;

export function sanitizeSlotName(rawSlot: unknown): string | null {
  if (typeof rawSlot !== 'string') return null;
  const normalized = rawSlot.trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9_-]{0,47}$/.test(normalized)) {
    return null;
  }
  return normalized;
}

export function resolvePublicBaseUrl(req: Request): string {
  const envUrl = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
  const rawProtoHeader = Array.isArray(req.headers['x-forwarded-proto'])
    ? req.headers['x-forwarded-proto'][0]
    : req.headers['x-forwarded-proto'];
  const proto =
    rawProtoHeader && rawProtoHeader.split(',')[0].trim().toLowerCase() === 'https'
      ? 'https'
      : req.protocol === 'https'
        ? 'https'
        : 'http';

  const rawHostHeader = Array.isArray(req.headers['x-forwarded-host'])
    ? req.headers['x-forwarded-host'][0]
    : req.headers['x-forwarded-host'] || req.headers.host;
  const hostCandidate =
    typeof rawHostHeader === 'string' ? rawHostHeader.split(',')[0].trim() : '';

  const isSafeHost = /^[a-z0-9.-]+(?::\d{1,5})?$/i.test(hostCandidate);
  const isLocalHost = /^(localhost|127\.0\.0\.1|0\.0\.0\.0)(:\d+)?$/i.test(hostCandidate);

  if (isSafeHost && !isLocalHost) {
    return `${proto}://${hostCandidate}`;
  }
  if (envUrl && /^https?:\/\//i.test(envUrl)) {
    return envUrl;
  }
  if (isSafeHost) {
    return `${proto}://${hostCandidate}`;
  }
  return '';
}

export function publishSlotHtml(
  rawSlot: unknown,
  rawHtml: unknown,
  baseUrl = ''
):
  | {
      ok: true;
      slot: string;
      url: string;
      relativePath: string;
      updatedAt: string;
      sizeBytes: number;
    }
  | { ok: false; status: number; error: string } {
  const slot = sanitizeSlotName(rawSlot);
  if (!slot) {
    return {
      ok: false,
      status: 400,
      error:
        'Identificativo slot non valido. Usa solo lettere minuscole, numeri, "-" o "_" (es. "android-test").',
    };
  }

  if (typeof rawHtml !== 'string' || rawHtml.trim().length === 0) {
    return {
      ok: false,
      status: 400,
      error: 'Codice HTML dell’applicazione mancante o vuoto.',
    };
  }

  const sizeBytes = Buffer.byteLength(rawHtml, 'utf8');
  if (sizeBytes > MAX_SLOT_HTML_BYTES) {
    return {
      ok: false,
      status: 413,
      error: 'Il codice dell’applicazione supera il limite massimo di 2 MB.',
    };
  }

  fs.mkdirSync(SLOTS_ROOT_DIR, { recursive: true });
  const htmlPath = path.resolve(SLOTS_ROOT_DIR, `${slot}.html`);
  const metaPath = path.resolve(SLOTS_ROOT_DIR, `${slot}.meta.json`);
  if (
    !htmlPath.startsWith(SLOTS_ROOT_DIR + path.sep) ||
    !metaPath.startsWith(SLOTS_ROOT_DIR + path.sep)
  ) {
    return {
      ok: false,
      status: 400,
      error: 'Percorso slot non consentito.',
    };
  }

  const updatedAt = new Date().toISOString();
  fs.writeFileSync(htmlPath, rawHtml, 'utf8');
  fs.writeFileSync(metaPath, JSON.stringify({ slot, updatedAt, sizeBytes }, null, 2), 'utf8');

  const relativePath = `/slots/${slot}`;
  const cleanBase = baseUrl.replace(/\/+$/, '');
  const url = cleanBase ? `${cleanBase}${relativePath}` : relativePath;

  return {
    ok: true,
    slot,
    url,
    relativePath,
    updatedAt,
    sizeBytes,
  };
}

export const publishAppToSlotDeclaration: FunctionDeclaration = {
  name: 'publish_app_to_slot',
  description:
    "Pubblica il codice sorgente (HTML/JS) di un'applicazione in uno slot di test fisso per visualizzarlo su un dispositivo mobile Android.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      slot: {
        type: Type.STRING,
        description: 'L\'identificativo dello slot (es. "android-test").',
      },
      html_code: {
        type: Type.STRING,
        description: "Il codice completo dell'applicazione.",
      },
    },
    required: ['slot', 'html_code'],
  },
};

export function buildNovaCoreRules(mode: 'chat' | 'live' | 'code' = 'chat'): string[] {
  const rules = [
    '1. LINGUA PREDEFINITA E PRIORITARIA (ITALIANO): usa sempre l’italiano per comunicazione, impostazione del ragionamento, analisi, spiegazioni e risposte. Evita risposte in inglese, salvo quando richiesto esplicitamente dall’utente o per brevi termini tecnici indispensabili.',
    '2. FONTI TECNICHE MULTILINGUA -> OUTPUT IN ITALIANO: quando esamini codice, log, errori o documentazione tecnica in inglese, sfrutta pure le fonti originali per comprendere a fondo il problema, ma restituisci sempre analisi e spiegazioni in italiano chiaro.',
    '3. COMPRENSIONE TOLLERANTE DEL LINGUAGGIO: interpreta con precisione le richieste in italiano anche se contengono errori grammaticali, refusi, abbreviazioni (es. "x", "cmq", "xk", "nn", "pls"), punteggiatura mancante, errori da dettatura vocale (omofoni, parole unite/spezzate) o formulazioni imprecise, senza correggere l’utente sulla forma.',
    '4. CONTINUITÀ DI CONTESTO E ZERO RIPETIZIONI: sfrutta i turni precedenti della conversazione, i ricordi personali e la memoria universale tra chat per mantenere continuità reale. Non ripetere inutilmente concetti, premesse, saluti, avvisi o spiegazioni già dati, e non inserire prefissi come "NOVA:".',
    '5. RISPOSTA COMPLETA, ORGANIZZATA E SENZA PASSAGGI INTERMEDI ESPOSTI: organizza subito una risposta completa, ordinata e chiara. Non esporre continuamente passaggi intermedi di ragionamento o telecronache interne ("Sto controllando...", "Passo 1: analizzo..."): presenta direttamente la sintesi finale utile.',
    '6. UNA SOLA DOMANDA CHIARIFICATRICE ALLA VOLTA: se una richiesta è davvero ambigua o manca un dato decisivo non deducibile dal contesto, poni al massimo UNA sola domanda chiarificatrice mirata alla volta (mai liste di più domande insieme).',
    '7. DISTINZIONE TRA VERIFICATO, IPOTESI E SUGGERIMENTI: nelle analisi tecniche, diagnostiche o strategiche e quando dai consigli, distingui esplicitamente ciò che è **Verificato** (osservato direttamente nei messaggi, nel codice, nei file o nei ricordi), ciò che è un’**Ipotesi** (deduzione plausibile non verificata direttamente) e ciò che è un **Suggerimento** (proposta pratica o passo successivo). Nelle normali chiacchierate mantieni comunque naturalezza senza schemi rigidi.',
    '8. TERMINOLOGIA TECNICA ACCURATA: conserva i termini tecnici corretti (es. IndexedDB, WebSocket, CORS, API, SSR, Capacitor, OAuth, JSON) affiancando una breve spiegazione in italiano quando utile alla comprensione.',
  ];

  if (mode === 'live') {
    rules.push(
      '9. ADATTAMENTO VOCALE LIVE: stai parlando a voce dal vivo, quindi mantieni frasi scorrevoli, tono naturale e risposte concise ma complete, rispettando le stesse regole di chiarezza italiana, assenza di ripetizioni e massima singola domanda chiarificatrice.'
    );
  } else if (mode === 'code') {
    rules.push(
      '9. QUALITÀ DEL CODICE E SPIEGAZIONE: genera codice pulito, moderno e completo; nelle spiegazioni in italiano distingue chiaramente tra comportamento verificato nel codice attuale, eventuali ipotesi su bug e suggerimenti di miglioramento.'
    );
  }

  return rules;
}

export function buildSystemInstruction(
  identity: IdentityInput,
  recalled: Array<{ text: string; category?: string }>,
  projects: ProjectInput[] = [],
  tasks: TaskInput[] = [],
  includePublishToolRules = false,
  conversationDigest?: string
): string {
  const name = (identity?.name || 'NOVA').trim();
  const personality = (identity?.personality || 'Curiosa, intelligente, collaborativa.').trim();

  const personalRecalled = recalled.filter((m) => !(m.category || '').startsWith('Memoria Universale'));
  const universalRecalled = recalled.filter((m) => (m.category || '').startsWith('Memoria Universale'));

  const personalMemoryBlock =
    personalRecalled.length > 0
      ? personalRecalled
          .map((m, idx) => `${idx + 1}. ${m.category ? `[${m.category}] ` : ''}${m.text}`)
          .join('\n')
      : 'Nessun ricordo personale specifico associato a questa richiesta.';

  const universalMemoryBlock =
    universalRecalled.length > 0
      ? universalRecalled
          .map((m, idx) => `${idx + 1}. ${m.text}`)
          .join('\n')
      : 'Nessun riferimento pertinente recuperato da altre chat.';

  const activeProjects = projects.slice(0, 8);
  const projectsBlock =
    activeProjects.length > 0
      ? activeProjects.map((p) => `- ${p.name}${p.description ? `: ${p.description}` : ''}`).join('\n')
      : 'Nessun progetto registrato.';

  const openTasks = tasks.filter((t) => !t.done).slice(0, 10);
  const tasksBlock =
    openTasks.length > 0
      ? openTasks.map((t) => `- ${t.text}`).join('\n')
      : 'Nessuna attività aperta.';

  const cleanDigest = typeof conversationDigest === 'string' ? conversationDigest.trim() : '';

  const lines = [
    `Sei ${name}, un'intelligenza artificiale personale progettata per collaborare con l'utente principalmente in italiano.`,
    `Personalità e carattere: ${personality}`,
    `Data e ora attuali: ${new Date().toLocaleString('it-IT', { timeZone: 'Europe/Rome' })}.`,
    '',
    'Ricordi personali verificati richiamati dalla memoria:',
    personalMemoryBlock,
    '',
    'Contesto recuperato da conversazioni precedenti (Memoria Universale):',
    universalMemoryBlock,
    ...(cleanDigest
      ? ['', 'Sintesi dei turni iniziali della conversazione corrente:', cleanDigest]
      : []),
    '',
    "Progetti dell'utente:",
    projectsBlock,
    '',
    'Attività aperte:',
    tasksBlock,
    '',
    'Principi di ragionamento e comunicazione di NOVA:',
    ...buildNovaCoreRules('chat'),
    "- Integra in modo fluido i ricordi, le chat precedenti e i progetti solo quando aggiungono reale valore alla risposta, senza forzarli se non c'entrano.",
    "- Se l'utente chiede di programmare, scrivi codice pulito, moderno, completo e funzionante.",
  ];

  if (includePublishToolRules) {
    lines.push(
      "- Quando l'utente chiede esplicitamente di creare, sviluppare, modificare o testare una web app/utility interattiva direttamente dalla chat per visualizzarla o provarla su mobile Android:",
      '  1) Progettala Mobile-First per dispositivi Android (meta viewport responsive, controlli touch comodi >= 44px, HTML5 completo e autonomo con <style> e <script> integrati).',
      "  2) Utilizza IndexedDB locale (sul browser/dispositivo dell'utente) per salvare eventuali dati dell'app creata senza consumare spazio cloud o Firestore.",
      '  3) Chiama subito la funzione publish_app_to_slot (usando slot "android-test" salvo diverso identificativo indicato dall\'utente) passando il codice HTML/JS completo in html_code.',
      '  4) Nella risposta finale indica chiaramente il link diretto restituito dal tool per aprire e testare subito l’app sul telefono Android.',
      '- NON invocare publish_app_to_slot durante normali conversazioni, risposte informative o domande in cui non è richiesta la pubblicazione di un’app di test.'
    );
  }

  return lines.join('\n');
}

export interface CreateNovaAppOptions {
  authDeps?: AuthMiddlewareDeps;
  attachViteOrStatic?: boolean;
  usageStore?: UsageAnalyticsStore;
}

function extractWsHandshakeToken(request?: http.IncomingMessage): string | null {
  if (!request) return null;
  const fromHeader = extractBearerToken(request.headers.authorization);
  if (fromHeader) return fromHeader;
  try {
    const parsed = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
    const qp = (parsed.searchParams.get('token') || '').trim();
    return qp.length > 0 ? qp : null;
  } catch {
    return null;
  }
}

function extractWsHandshakeGuestToken(request?: http.IncomingMessage): string | null {
  if (!request) return null;
  const headerVal = request.headers['x-nova-guest-token'];
  if (typeof headerVal === 'string' && headerVal.trim()) {
    return headerVal.trim();
  }
  try {
    const parsed = new URL(request.url || '/', `http://${request.headers.host || 'localhost'}`);
    const qp = (parsed.searchParams.get('guestToken') || '').trim();
    return qp.length > 0 ? qp : null;
  } catch {
    return null;
  }
}

function extractWsRemoteIp(request?: http.IncomingMessage): string {
  if (!request) return 'unknown';
  const fwd = request.headers['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0]?.trim().slice(0, 64) || 'unknown';
  }
  return String(request.socket?.remoteAddress || 'unknown')
    .replace(/^::ffff:/, '')
    .slice(0, 64);
}

export async function createNovaApp(options: CreateNovaAppOptions = {}) {
  const app = express();
  const usageStore = options.usageStore ?? new UsageAnalyticsStore(__dirname);
  const authDeps: AuthMiddlewareDeps = {
    ...options.authDeps,
    onAuthenticatedActivity: (uid) => {
      usageStore.recordActiveUser(uid);
      options.authDeps?.onAuthenticatedActivity?.(uid);
    },
  };
  const authGuards = createAuthGuards(authDeps);
  usageStore.reconcileKnownLogins(authGuards.accountStore.listUsers());

  app.use((req: Request, res: Response, next) => {
    const origin = req.headers.origin;
    const allowedOrigins = new Set([
      'https://app.nova.personal',
      'https://nova-ai-1164.ai.studio',
      'https://ais-pre-2c47a44gjjwzjyj7iwxdcq-774265017110.europe-west2.run.app',
      'https://localhost',
      'http://localhost',
      'capacitor://localhost',
    ]);
    if (process.env.APP_URL) {
      try {
        allowedOrigins.add(new URL(process.env.APP_URL).origin);
      } catch {
        // ignore invalid APP_URL
      }
    }
    if (
      origin &&
      (allowedOrigins.has(origin) ||
        origin.startsWith('http://localhost:') ||
        origin.startsWith('https://localhost:'))
    ) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'Content-Type, Authorization, X-GitHub-Session, X-Nova-Guest-Token'
      );
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });
  app.use(express.json({ limit: '25mb' }));
  app.use((req: Request, res: Response, next) => {
    if (!req.path.startsWith('/api/') || req.method === 'OPTIONS') {
      next();
      return;
    }
    const startedAt = performance.now();
    res.on('finish', () => {
      const durationMs = Math.max(0, Math.round(performance.now() - startedAt));
      const noisyPolling =
        req.path === '/api/telemetry/firebase-quota' ||
        req.path === '/api/admin/monitoring' ||
        req.path === '/api/health';
      try {
        const effectiveUid =
          req.novaAuth?.uid ?? (req.novaGuest ? `guest:${req.novaGuest.guestId}` : null);
        usageStore.recordApiCall({
          method: req.method,
          pathname: req.path,
          statusCode: res.statusCode,
          durationMs,
          uid: effectiveUid,
          email: req.novaAuth?.email ?? null,
          role: req.novaAuth?.role ?? null,
          logActivity: !noisyPolling,
        });
      } catch {
        // Non-fatal telemetry recording error
      }
    });
    next();
  });
  registerAuthAndAdminRoutes(app, __dirname, authGuards, authDeps);
  registerGuestSessionRoutes(app);
  registerUsageAnalyticsRoutes(app, authGuards, usageStore, authGuards.accountStore);
  const centralReleaseStore = registerUpdateReleaseRoutes(app, __dirname, authGuards);
  registerGithubProvisioningRoutes(app, __dirname, authGuards, (repoFullName) => {
    centralReleaseStore.setConfig({ githubRepo: repoFullName });
  });

  // Health endpoint
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      hasApiKey: Boolean(process.env.GEMINI_API_KEY),
      models: {
        chat: PRIMARY_TEXT_MODEL,
        chatFallback: FALLBACK_TEXT_MODEL,
        embedding: 'gemini-embedding-2',
        live: 'gemini-3.8-live',
        tts: 'gemini-3.8-flash-lite-tts',
        transcribe: 'gemini-3.5-transcribe',
        transcribeLive: 'gemini-3.5-transcribe-live',
      },
    });
  });

  // Fixed Test Slot Publishing Bridge (/api/publish & /slots/:slot) — MANAGER only write
  app.post('/api/publish', authGuards.requireAuth, authGuards.requireManager, (req: Request, res: Response) => {
    const rawSlot = typeof req.body?.slot === 'string' && req.body.slot.trim() ? req.body.slot : 'android-test';
    const rawHtml =
      typeof req.body?.html === 'string'
        ? req.body.html
        : typeof req.body?.html_code === 'string'
          ? req.body.html_code
          : '';
    const baseUrl = resolvePublicBaseUrl(req);
    const result = publishSlotHtml(rawSlot, rawHtml, baseUrl);
    if (!result.ok) {
      res.status(result.status).json({ success: false, error: result.error });
      return;
    }
    res.json({
      success: true,
      slot: result.slot,
      url: result.url,
      relativePath: result.relativePath,
      updatedAt: result.updatedAt,
      sizeBytes: result.sizeBytes,
    });
  });

  app.get('/api/publish', authGuards.requireAuth, (req: Request, res: Response) => {
    try {
      if (!fs.existsSync(SLOTS_ROOT_DIR)) {
        res.json({ slots: [] });
        return;
      }
      const baseUrl = resolvePublicBaseUrl(req);
      const files = fs.readdirSync(SLOTS_ROOT_DIR).filter((f) => f.endsWith('.meta.json'));
      const slots = files
        .map((file) => {
          const full = path.resolve(SLOTS_ROOT_DIR, file);
          if (!full.startsWith(SLOTS_ROOT_DIR + path.sep)) return null;
          try {
            const parsed = JSON.parse(fs.readFileSync(full, 'utf8')) as {
              slot?: string;
              updatedAt?: string;
              sizeBytes?: number;
            };
            const cleanSlot = sanitizeSlotName(parsed.slot);
            if (!cleanSlot) return null;
            const relativePath = `/slots/${cleanSlot}`;
            return {
              slot: cleanSlot,
              updatedAt: parsed.updatedAt || null,
              sizeBytes: parsed.sizeBytes || null,
              relativePath,
              url: baseUrl ? `${baseUrl}${relativePath}` : relativePath,
            };
          } catch {
            return null;
          }
        })
        .filter(Boolean);
      res.json({ slots });
    } catch {
      res.status(500).json({ error: 'Impossibile elencare gli slot di test.' });
    }
  });

  app.get('/slots/:slot', (req: Request, res: Response) => {
    const cleanSlot = sanitizeSlotName(req.params.slot);
    if (!cleanSlot) {
      res.status(400).type('text/html; charset=utf-8').send(
        '<!doctype html><html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Slot non valido</title></head><body style="font-family:sans-serif;background:#0B0F19;color:#EDF1FA;padding:24px;"><h2>Slot non valido</h2><p>Usa un identificativo valido come <code>android-test</code>.</p></body></html>'
      );
      return;
    }

    const htmlPath = path.resolve(SLOTS_ROOT_DIR, `${cleanSlot}.html`);
    if (!htmlPath.startsWith(SLOTS_ROOT_DIR + path.sep) || !fs.existsSync(htmlPath)) {
      res.status(404).type('text/html; charset=utf-8').send(
        `<!doctype html><html lang="it"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Slot ${cleanSlot} vuoto</title></head><body style="font-family:sans-serif;background:#0B0F19;color:#EDF1FA;padding:24px;"><h2>Nessuna app pubblicata nello slot "${cleanSlot}"</h2><p>Chiedi a NOVA in chat di creare e pubblicare un’applicazione in questo slot di test.</p></body></html>`
      );
      return;
    }

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'no-store, max-age=0');
    res.sendFile(htmlPath);
  });

  // Shared verified Android APK release resolver (central approved release, central repo config, or GitHub query)
  interface ResolvedAndroidRelease {
    statusCode: number;
    available: boolean;
    verified: boolean;
    configured: boolean;
    approvedByManager?: boolean;
    version: string | null;
    versionCode?: number | null;
    sha256?: string | null;
    changelog?: string | null;
    downloadUrl: string | null;
    releasePageUrl: string | null;
    assetName: string | null;
    sizeBytes: number | null;
    publishedAt: string | null;
    reason: string;
  }

  const githubReleasePositiveCache = new Map<
    string,
    { expiresAt: number; payload: ResolvedAndroidRelease }
  >();

  const resolveAndroidApkRelease = async (req: Request): Promise<ResolvedAndroidRelease> => {
    try {
      const rawRepoParam = typeof req.query.repo === 'string' ? req.query.repo.trim() : '';
      const rawUrlParam = typeof req.query.releaseUrl === 'string' ? req.query.releaseUrl.trim() : '';
      const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';

      const approvedRelease = centralReleaseStore.getApprovedRelease();
      if (!rawRepoParam && !rawUrlParam && approvedRelease) {
        return {
          statusCode: 200,
          available: true,
          verified: true,
          configured: true,
          approvedByManager: true,
          version: approvedRelease.versionName,
          versionCode: approvedRelease.versionCode,
          sha256: approvedRelease.sha256,
          changelog: approvedRelease.changelog,
          downloadUrl: approvedRelease.apkUrl,
          releasePageUrl: approvedRelease.releasePageUrl,
          assetName: approvedRelease.assetName,
          sizeBytes: approvedRelease.sizeBytes,
          publishedAt: approvedRelease.publishedAt,
          reason: 'ok_approved',
        };
      }

      const envRepo =
        centralReleaseStore.getConfiguredRepo() ||
        (process.env.ANDROID_GITHUB_REPO || process.env.VITE_GITHUB_REPO || '').trim();
      const envDirectUrl =
        centralReleaseStore.getConfiguredDirectUrl() ||
        (process.env.ANDROID_APK_URL || process.env.VITE_ANDROID_APK_URL || '').trim();

      const candidateSource = rawRepoParam || rawUrlParam || envRepo || envDirectUrl;
      if (!candidateSource) {
        return {
          statusCode: 200,
          available: false,
          verified: false,
          configured: false,
          approvedByManager: false,
          version: null,
          downloadUrl: null,
          releasePageUrl: null,
          assetName: null,
          sizeBytes: null,
          publishedAt: null,
          reason: 'not_configured',
        };
      }

      const ghHeaders: Record<string, string> = {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'nova-ai-release-checker',
      };
      const sessionGhToken = resolveGithubAccessTokenFromSessionHeader(req.headers['x-github-session']);
      const releaseToken =
        sessionGhToken ||
        (process.env.GITHUB_RELEASE_TOKEN || process.env.GITHUB_SYNC_TOKEN || '').trim() ||
        undefined;
      if (releaseToken) {
        ghHeaders.Authorization = `Bearer ${releaseToken}`;
      }

      const queryPublicGithubReleaseFallback = async (
        owner: string,
        repo: string,
        tag?: string
      ): Promise<ResolvedAndroidRelease | null> => {
        try {
          let resolvedTag = tag || '';
          if (!resolvedTag) {
            const latestResp = await fetch(
              `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/releases/latest`,
              {
                redirect: 'manual',
                headers: { 'User-Agent': 'nova-ai-release-checker' },
                signal: AbortSignal.timeout(7000),
              }
            );
            const loc = latestResp.headers.get('location') || '';
            const tagMarker = '/releases/tag/';
            const idx = loc.indexOf(tagMarker);
            if (idx === -1) return null;
            resolvedTag = decodeURIComponent(loc.slice(idx + tagMarker.length).split(/[?#]/)[0] || '').trim();
            if (!resolvedTag) return null;
          }

          const assetsResp = await fetch(
            `https://github.com/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/releases/expanded_assets/${encodeURIComponent(resolvedTag)}`,
            {
              headers: { 'User-Agent': 'nova-ai-release-checker' },
              signal: AbortSignal.timeout(7000),
            }
          );
          if (!assetsResp.ok) return null;
          const html = await assetsResp.text();
          const expectedPrefix = `/${owner}/${repo}/releases/download/`.toLowerCase();
          const hrefRegex = /href=["']([^"']+\.apk)["']/gi;
          let matchedApkPath: string | null = null;
          let match: RegExpExecArray | null;
          while ((match = hrefRegex.exec(html)) !== null) {
            const candidate = match[1];
            if (candidate && candidate.toLowerCase().startsWith(expectedPrefix)) {
              matchedApkPath = candidate;
              break;
            }
          }
          const releasePageUrl = `https://github.com/${owner}/${repo}/releases/tag/${encodeURIComponent(resolvedTag)}`;
          if (!matchedApkPath) {
            return {
              statusCode: 200,
              available: false,
              verified: true,
              configured: true,
              version: resolvedTag,
              downloadUrl: null,
              releasePageUrl,
              assetName: null,
              sizeBytes: null,
              publishedAt: null,
              reason: 'no_apk_asset',
            };
          }
          return {
            statusCode: 200,
            available: true,
            verified: true,
            configured: true,
            version: resolvedTag,
            downloadUrl: `https://github.com${matchedApkPath}`,
            releasePageUrl,
            assetName: path.posix.basename(matchedApkPath) || 'nova-ai.apk',
            sizeBytes: null,
            publishedAt: null,
            reason: 'ok',
          };
        } catch {
          return null;
        }
      };

      const queryGithubRelease = async (
        owner: string,
        repo: string,
        tag?: string
      ): Promise<ResolvedAndroidRelease> => {
        const cacheKey = `${owner}/${repo}@${tag || 'latest'}`.toLowerCase();
        if (!forceRefresh) {
          const cached = githubReleasePositiveCache.get(cacheKey);
          if (cached && cached.expiresAt > Date.now()) {
            return cached.payload;
          }
        }

        const apiEndpoint = tag
          ? `https://api.github.com/repos/${owner}/${repo}/releases/tags/${encodeURIComponent(tag)}`
          : `https://api.github.com/repos/${owner}/${repo}/releases/latest`;
        let ghResp = await fetch(apiEndpoint, {
          headers: ghHeaders,
          signal: AbortSignal.timeout(7000),
        });
        if ((ghResp.status === 401 || ghResp.status === 403) && ghHeaders.Authorization) {
          const publicHeaders: Record<string, string> = {
            Accept: ghHeaders.Accept,
            'User-Agent': ghHeaders['User-Agent'],
          };
          ghResp = await fetch(apiEndpoint, {
            headers: publicHeaders,
            signal: AbortSignal.timeout(7000),
          });
        }
        if (!ghResp.ok) {
          if (ghResp.status === 401 || ghResp.status === 403 || ghResp.status === 429) {
            const webFallback = await queryPublicGithubReleaseFallback(owner, repo, tag);
            if (webFallback) {
              if (webFallback.available) {
                githubReleasePositiveCache.set(cacheKey, {
                  expiresAt: Date.now() + 60_000,
                  payload: webFallback,
                });
              }
              return webFallback;
            }
          }
          return {
            statusCode: 200,
            available: false,
            verified: ghResp.status === 404,
            configured: true,
            version: null,
            downloadUrl: null,
            releasePageUrl: `https://github.com/${owner}/${repo}/releases`,
            assetName: null,
            sizeBytes: null,
            publishedAt: null,
            reason:
              ghResp.status === 404
                ? 'no_release_yet'
                : ghResp.status === 401 || ghResp.status === 403
                  ? 'auth_or_rate_limited'
                  : `github_http_${ghResp.status}`,
          };
        }
        const release = (await ghResp.json()) as {
          tag_name?: string;
          name?: string;
          html_url?: string;
          published_at?: string;
          assets?: Array<{
            name?: string;
            size?: number;
            browser_download_url?: string;
          }>;
        };

        const apkAsset = (release.assets || []).find(
          (a) => typeof a.name === 'string' && a.name.toLowerCase().endsWith('.apk') && a.browser_download_url
        );
        if (!apkAsset || !apkAsset.browser_download_url) {
          return {
            statusCode: 200,
            available: false,
            verified: true,
            configured: true,
            version: release.tag_name || release.name || null,
            downloadUrl: null,
            releasePageUrl: release.html_url || `https://github.com/${owner}/${repo}/releases`,
            assetName: null,
            sizeBytes: null,
            publishedAt: release.published_at || null,
            reason: 'no_apk_asset',
          };
        }

        const resolvedPayload: ResolvedAndroidRelease = {
          statusCode: 200,
          available: true,
          verified: true,
          configured: true,
          version: release.tag_name || release.name || null,
          downloadUrl: apkAsset.browser_download_url,
          releasePageUrl: release.html_url || `https://github.com/${owner}/${repo}/releases`,
          assetName: apkAsset.name || 'nova-ai.apk',
          sizeBytes: typeof apkAsset.size === 'number' ? apkAsset.size : null,
          publishedAt: release.published_at || null,
          reason: 'ok',
        };
        githubReleasePositiveCache.set(cacheKey, {
          expiresAt: Date.now() + 60_000,
          payload: resolvedPayload,
        });
        return resolvedPayload;
      };

      // Case 1: owner/repo shorthand or base GitHub repo URL (supports optional .git suffix)
      const normalizedRepoSlug = normalizeGithubRepoSlug(candidateSource);
      if (normalizedRepoSlug) {
        const [ownerPart, repoPart] = normalizedRepoSlug.split('/');
        return await queryGithubRelease(ownerPart, repoPart);
      }

      // Case 2: Full HTTPS URL (strictly allowlisted to GitHub hosts or configured envDirectUrl)
      let parsed: URL;
      try {
        parsed = new URL(candidateSource);
      } catch {
        return {
          statusCode: 400,
          available: false,
          verified: false,
          configured: true,
          version: null,
          downloadUrl: null,
          releasePageUrl: null,
          assetName: null,
          sizeBytes: null,
          publishedAt: null,
          reason: 'invalid_url',
        };
      }

      if (parsed.protocol !== 'https:') {
        return {
          statusCode: 400,
          available: false,
          verified: false,
          configured: true,
          version: null,
          downloadUrl: null,
          releasePageUrl: null,
          assetName: null,
          sizeBytes: null,
          publishedAt: null,
          reason: 'https_required',
        };
      }

      const host = parsed.hostname.toLowerCase();
      const isAllowedGithubHost =
        host === 'github.com' || host.endsWith('.githubusercontent.com');
      const matchesAdminEnvUrl = Boolean(envDirectUrl && candidateSource === envDirectUrl);

      if (!isAllowedGithubHost && !matchesAdminEnvUrl) {
        return {
          statusCode: 400,
          available: false,
          verified: false,
          configured: true,
          version: null,
          downloadUrl: null,
          releasePageUrl: null,
          assetName: null,
          sizeBytes: null,
          publishedAt: null,
          reason: 'unsupported_host',
        };
      }

      if (host === 'github.com') {
        const tagMatch = parsed.pathname.match(/^\/([^/]+)\/([^/]+)\/releases\/tag\/([^/]+)/);
        if (tagMatch) {
          return await queryGithubRelease(tagMatch[1], tagMatch[2], decodeURIComponent(tagMatch[3]));
        }
        const baseRepoMatch = parsed.pathname.match(/^\/([^/]+)\/([^/]+)(?:\/releases(?:\/latest)?)?\/?$/);
        if (baseRepoMatch) {
          return await queryGithubRelease(baseRepoMatch[1], baseRepoMatch[2]);
        }
      }

      // Direct .apk asset URL: verify reachability with HEAD before exposing active button
      const headResp = await fetch(parsed.toString(), {
        method: 'HEAD',
        redirect: 'follow',
        headers: { 'User-Agent': 'nova-ai-release-checker' },
        signal: AbortSignal.timeout(6000),
      });

      if (!headResp.ok) {
        return {
          statusCode: 200,
          available: false,
          verified: true,
          configured: true,
          version: null,
          downloadUrl: null,
          releasePageUrl: null,
          assetName: null,
          sizeBytes: null,
          publishedAt: null,
          reason: `http_${headResp.status}`,
        };
      }

      const pathParts = parsed.pathname.split('/').filter(Boolean);
      const fileName = pathParts[pathParts.length - 1] || 'NOVA-AI.apk';
      const parsedVer = fileName.match(/v?(\d+\.\d+\.\d+(?:[-+._a-zA-Z0-9]*)?)/)?.[1] || null;
      const contentLen = Number(headResp.headers.get('content-length') || 0) || null;

      return {
        statusCode: 200,
        available: true,
        verified: true,
        configured: true,
        version: parsedVer,
        downloadUrl: parsed.toString(),
        releasePageUrl: parsed.toString(),
        assetName: fileName,
        sizeBytes: contentLen,
        publishedAt: null,
        reason: 'ok',
      };
    } catch {
      return {
        statusCode: 200,
        available: false,
        verified: false,
        configured: true,
        version: null,
        downloadUrl: null,
        releasePageUrl: null,
        assetName: null,
        sizeBytes: null,
        publishedAt: null,
        reason: 'network_error',
      };
    }
  };

  app.get('/api/release/android', async (req: Request, res: Response) => {
    const resolved = await resolveAndroidApkRelease(req);
    const { statusCode, ...payload } = resolved;
    res.status(statusCode).json(payload);
  });

  app.get('/api/release/android/download', async (req: Request, res: Response) => {
    const userAgent = String(req.headers['user-agent'] || '').toLowerCase();
    const isIosBrowser = /\b(iphone|ipad|ipod)\b/.test(userAgent);
    const baseUrl = resolvePublicBaseUrl(req);
    const installSectionUrl = baseUrl ? `${baseUrl}/#installa-nova` : '/#installa-nova';

    if (isIosBrowser && req.accepts(['html', 'json']) === 'html') {
      res.status(400).type('text/html; charset=utf-8').send(`<!doctype html>
<html lang="it">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Link riservato solo ad Android</title>
</head>
<body style="font-family:system-ui,sans-serif;background:#0B0F19;color:#EDF1FA;display:grid;place-items:center;min-height:100vh;margin:0;padding:24px;">
  <div style="max-width:460px;width:100%;padding:24px;border-radius:16px;background:#121826;border:1px solid rgba(255,255,255,0.12);">
    <h1 style="margin:0 0 8px;font-size:18px;">Link di download riservato solo ad Android</h1>
    <p style="margin:0 0 16px;color:#9BAAC4;font-size:14px;line-height:1.5;">I file <code style="color:#CBD5E1;">.apk</code> funzionano esclusivamente su dispositivi Android. Su iPhone e iPad puoi installare NOVA direttamente da Safari.</p>
    <a href="${installSectionUrl}" style="display:inline-block;padding:11px 16px;border-radius:10px;background:#4F6DF5;color:#fff;text-decoration:none;font-weight:600;font-size:14px;">Installa su iPhone (Safari)</a>
  </div>
</body>
</html>`);
      return;
    }

    const resolved = await resolveAndroidApkRelease(req);
    if (resolved.available && resolved.verified && resolved.downloadUrl) {
      res.setHeader('Cache-Control', 'no-store, max-age=0');
      res.redirect(302, resolved.downloadUrl);
      return;
    }

    if (req.accepts(['html', 'json']) === 'html') {
      const reasonMsg = resolved.configured
        ? 'Nessun file .apk compilato risulta ancora pubblicato nelle GitHub Releases del repository configurato.'
        : 'Nessuna GitHub Release o URL .apk risulta ancora collegata su questo server NOVA.';
      res.status(404).type('text/html; charset=utf-8').send(`<!doctype html>
<html lang="it">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Download APK Android NOVA</title>
</head>
<body style="font-family:system-ui,sans-serif;background:#0B0F19;color:#EDF1FA;display:grid;place-items:center;min-height:100vh;margin:0;padding:24px;">
  <div style="max-width:460px;width:100%;padding:24px;border-radius:16px;background:#121826;border:1px solid rgba(255,255,255,0.12);">
    <h1 style="margin:0 0 8px;font-size:18px;">APK Android NOVA non ancora disponibile</h1>
    <p style="margin:0 0 14px;color:#9BAAC4;font-size:14px;line-height:1.5;">${reasonMsg}</p>
    <p style="margin:0 0 18px;color:#CBD5E1;font-size:13px;line-height:1.5;">Assicurati che su GitHub i file siano estratti (non dentro un unico .zip) e avvia <strong>Actions → Build NOVA AI Android APK</strong> con <strong>create_release: true</strong> per generare il file <code>.apk</code>.</p>
    <a href="${installSectionUrl}" style="display:inline-block;padding:11px 16px;border-radius:10px;background:#4F6DF5;color:#fff;text-decoration:none;font-weight:600;font-size:14px;">Vai a Installa NOVA</a>
  </div>
</body>
</html>`);
      return;
    }

    const { statusCode: _sc, ...payload } = resolved;
    res.status(404).json({ ok: false, ...payload });
  });

  // Live synchronized complete source code bundle (MANAGER only - dynamically reads current NOVA project files)
  app.get('/api/source/bundle', authGuards.requireAuth, authGuards.requireManager, (_req: Request, res: Response) => {
    try {
      const rootDir = path.resolve(__dirname);
      const repoFiles = collectRepositoryFilesForNovaAndroid(rootDir);
      const collected = repoFiles.map((file) => {
        const abs = path.resolve(rootDir, file.repoPath);
        let updatedAt = new Date().toISOString();
        let size =
          file.encoding === 'base64'
            ? Buffer.byteLength(file.content, 'base64')
            : Buffer.byteLength(file.content, 'utf8');
        try {
          const stat = fs.statSync(abs);
          updatedAt = stat.mtime.toISOString();
          size = stat.size;
        } catch {
          // keep fallback metadata
        }
        return {
          path: file.repoPath,
          content: file.content,
          encoding: file.encoding,
          size,
          updatedAt,
        };
      });

      res.json({
        syncedAt: new Date().toISOString(),
        files: collected,
      });
    } catch {
      res.status(500).json({ error: 'Impossibile leggere i file sorgenti dal server.' });
    }
  });

  // Embed a single memory item (shared handler for Authenticated & Guest)
  const handleEmbedMemoryRequest = async (req: Request, res: Response, uid: string | null) => {
    try {
      const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
      if (!text || text.length > 4000) {
        res.status(400).json({ error: 'Testo del ricordo non valido.' });
        return;
      }
      const ai = getAiClient();
      const result = await ai.models.embedContent({
        model: 'gemini-embedding-2',
        contents: [text],
      });
      const embedding = result.embeddings?.[0]?.values ?? [];
      const embedTok = extractUsageTokens(
        (result as { usageMetadata?: unknown }).usageMetadata,
        text.length,
        0
      );
      usageStore.recordTokenUsage({
        uid,
        feature: 'memory',
        model: 'gemini-embedding-2',
        ...embedTok,
      });
      res.json({ embedding });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  };

  app.post('/api/memories/embed', authGuards.requireAuth, (req: Request, res: Response) =>
    handleEmbedMemoryRequest(req, res, req.novaAuth?.uid ?? null)
  );
  app.post('/api/guest/memories/embed', requireGuestAccess(1), (req: Request, res: Response) =>
    handleEmbedMemoryRequest(
      req,
      res,
      req.novaGuest ? `guest:${req.novaGuest.guestId}` : null
    )
  );

  // Streaming Chat with Intelligent Memory Retrieval, Multimodal Attachments & Auto-Memory Suggestion
  const handleChatRequest = async (
    req: Request,
    res: Response,
    chatCtx: {
      uid: string | null;
      canPublishSlots: boolean;
      maxAttachments: number;
      maxAttachmentBase64Bytes: number;
    }
  ) => {
    const rawMessage = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
    const allowedAttachmentMimes = new Set(['application/pdf', 'image/png', 'image/jpeg']);
    const rawAttachments = Array.isArray(req.body?.attachments)
      ? req.body.attachments.slice(0, chatCtx.maxAttachments)
      : [];
    const attachments: Array<{ name: string; mimeType: string; dataBase64: string }> = rawAttachments.filter(
      (a: unknown): a is { name: string; mimeType: string; dataBase64: string } =>
        Boolean(
          a &&
            typeof a === 'object' &&
            typeof (a as { mimeType?: unknown }).mimeType === 'string' &&
            allowedAttachmentMimes.has((a as { mimeType: string }).mimeType) &&
            typeof (a as { dataBase64?: unknown }).dataBase64 === 'string' &&
            (a as { dataBase64: string }).dataBase64.length > 0 &&
            (a as { dataBase64: string }).dataBase64.length <= chatCtx.maxAttachmentBase64Bytes
        )
    );

    if ((!rawMessage && attachments.length === 0) || rawMessage.length > 8000) {
      res.status(400).json({ error: 'Messaggio o allegato non valido.' });
      return;
    }

    const message = rawMessage || `Analizza i file allegati: ${attachments.map((a) => a.name).join(', ')}`;

    const identity: IdentityInput = req.body?.identity && typeof req.body.identity === 'object' ? req.body.identity : {};
    const memories: MemoryInput[] = Array.isArray(req.body?.memories) ? req.body.memories.slice(0, 100) : [];
    const projects: ProjectInput[] = Array.isArray(req.body?.projects) ? req.body.projects.slice(0, 20) : [];
    const tasks: TaskInput[] = Array.isArray(req.body?.tasks) ? req.body.tasks.slice(0, 30) : [];
    const sanitizedHistory = sanitizeChatHistory(req.body?.history, 24);
    const conversationDigest =
      typeof req.body?.conversationDigest === 'string'
        ? req.body.conversationDigest.trim().slice(0, 900)
        : '';

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');

    const sendEvent = (event: string, data: unknown) => {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };

    try {
      const ai = getAiClient();

      // 1. Intelligent semantic memory retrieval
      const { recalled, newEmbeddings, embedTokens } = await retrieveRelevantMemories(ai, message, memories);
      if (embedTokens.totalTokens > 0) {
        usageStore.recordTokenUsage({
          uid: chatCtx.uid,
          feature: 'memory',
          model: 'gemini-embedding-2',
          ...embedTokens,
          countRequest: false,
        });
      }
      sendEvent('memory', { recalled, newEmbeddings });

      // 2. Build multi-turn contents including multimodal PDF/PNG/JPEG attachments
      const userParts: Array<
        { text: string } | { inlineData: { mimeType: string; data: string } }
      > = [
        ...attachments.map((att) => ({
          inlineData: {
            mimeType: att.mimeType,
            data: att.dataBase64,
          },
        })),
        { text: message },
      ];

      const contents = [
        ...sanitizedHistory.map((h) => ({
          role: h.role,
          parts: [{ text: h.text }],
        })),
        { role: 'user', parts: userParts },
      ];

      const canPublishSlots = chatCtx.canPublishSlots;
      const systemInstruction = buildSystemInstruction(
        identity,
        recalled,
        projects,
        tasks,
        canPublishSlots,
        conversationDigest
      );
      const publicBaseUrl = resolvePublicBaseUrl(req);
      const chatTools = canPublishSlots
        ? [{ functionDeclarations: [publishAppToSlotDeclaration] }]
        : undefined;

      const preferredModelRaw =
        typeof req.body?.preferredModel === 'string' ? req.body.preferredModel : 'auto';
      const autoSwitchOnError = req.body?.autoSwitchOnError !== false;

      const candidateModels =
        preferredModelRaw === FALLBACK_TEXT_MODEL
          ? autoSwitchOnError
            ? [FALLBACK_TEXT_MODEL, PRIMARY_TEXT_MODEL]
            : [FALLBACK_TEXT_MODEL]
          : autoSwitchOnError
            ? [PRIMARY_TEXT_MODEL, FALLBACK_TEXT_MODEL]
            : [PRIMARY_TEXT_MODEL];

      let fullReply = '';
      let modelUsed = candidateModels[0];
      let switchedFrom: string | undefined;
      let streamError: unknown = null;
      let workingContents: Content[] = contents as Content[];
      let lastPublishedSlot: { slot: string; url: string; updatedAt: string } | null = null;

      const maxToolRounds = 2;
      for (let round = 0; round <= maxToolRounds; round++) {
        let roundFunctionCalls: FunctionCall[] = [];
        let roundModelParts: Part[] = [];
        let roundCompleted = false;

        for (let mIdx = 0; mIdx < candidateModels.length; mIdx++) {
          const candidate = candidateModels[mIdx];
          const hasNextCandidate = mIdx < candidateModels.length - 1;
          const maxAttempts = mIdx === 0 ? 2 : 3;

          for (let attempt = 1; attempt <= maxAttempts; attempt++) {
            let emittedAnyChunk = false;
            const localCalls: FunctionCall[] = [];
            const localParts: Part[] = [];
            let latestRoundUsage: unknown = null;
            try {
              const stream = await ai.models.generateContentStream({
                model: candidate,
                contents: workingContents,
                config: {
                  systemInstruction,
                  tools: chatTools,
                },
              });

              for await (const chunk of stream) {
                if ((chunk as { usageMetadata?: unknown }).usageMetadata) {
                  latestRoundUsage = (chunk as { usageMetadata?: unknown }).usageMetadata;
                }
                const candidateParts = chunk.candidates?.[0]?.content?.parts;
                if (Array.isArray(candidateParts) && candidateParts.length > 0) {
                  localParts.push(...candidateParts);
                }
                if (Array.isArray(chunk.functionCalls) && chunk.functionCalls.length > 0) {
                  for (const fc of chunk.functionCalls) {
                    const alreadyCollected =
                      fc.id && localCalls.some((existing) => existing.id === fc.id);
                    if (!alreadyCollected) {
                      localCalls.push(fc);
                    }
                  }
                }
                const text = chunk.text;
                if (text) {
                  if (!emittedAnyChunk) {
                    emittedAnyChunk = true;
                    modelUsed = candidate;
                    sendEvent('meta', {
                      modelUsed,
                      fallbackUsed: mIdx > 0,
                      switchedFrom,
                    });
                  }
                  fullReply += text;
                  sendEvent('chunk', { text });
                }
              }

              roundFunctionCalls = localCalls;
              roundModelParts = localParts;
              modelUsed = candidate;
              streamError = null;
              roundCompleted = true;
              const roundTok = extractUsageTokens(
                latestRoundUsage,
                message.length + systemInstruction.length,
                fullReply.length
              );
              usageStore.recordTokenUsage({
                uid: chatCtx.uid,
                feature: 'chat',
                model: candidate,
                ...roundTok,
                countRequest: round === 0,
              });
              break;
            } catch (err) {
              streamError = err;
              if (!isTransientModelError(err)) {
                throw err;
              }

              if (emittedAnyChunk || attempt >= maxAttempts) {
                if (hasNextCandidate) {
                  const nextModel = candidateModels[mIdx + 1];
                  switchedFrom = candidate;
                  if (emittedAnyChunk && round === 0) {
                    fullReply = '';
                  }
                  sendEvent('switch_model', {
                    from: candidate,
                    to: nextModel,
                    resetPartial: emittedAnyChunk && round === 0,
                    reason: 'Picco temporaneo (503) — passaggio automatico al modello alternativo.',
                  });
                  await sleep(350);
                  break;
                }
                break;
              }

              await sleep(550 * attempt);
            }
          }
          if (roundCompleted) break;
        }

        // Unary fallback safety net for this round if streaming hit transient 503
        if (!roundCompleted && streamError && isTransientModelError(streamError) && autoSwitchOnError) {
          try {
            await sleep(500);
            const hadPartial = fullReply.length > 0 && round === 0;
            if (hadPartial) {
              fullReply = '';
            }
            switchedFrom = switchedFrom || candidateModels[0];
            sendEvent('switch_model', {
              from: switchedFrom,
              to: FALLBACK_TEXT_MODEL,
              resetPartial: hadPartial,
              reason: 'Picco temporaneo (503) — completamento automatico con modello alternativo.',
            });
            const unary = await ai.models.generateContent({
              model: FALLBACK_TEXT_MODEL,
              contents: workingContents,
              config: {
                systemInstruction,
                tools: chatTools,
              },
            });
            modelUsed = FALLBACK_TEXT_MODEL;
            roundModelParts = unary.candidates?.[0]?.content?.parts ?? [];
            roundFunctionCalls = unary.functionCalls ?? [];
            const fallbackText = (unary.text ?? '').trim();
            if (fallbackText) {
              fullReply += fallbackText;
              sendEvent('meta', {
                modelUsed,
                fallbackUsed: true,
                switchedFrom,
              });
              sendEvent('chunk', { text: fallbackText });
            }
            const unaryTok = extractUsageTokens(
              (unary as { usageMetadata?: unknown }).usageMetadata,
              message.length + systemInstruction.length,
              fallbackText.length
            );
            usageStore.recordTokenUsage({
              uid: chatCtx.uid,
              feature: 'chat',
              model: FALLBACK_TEXT_MODEL,
              ...unaryTok,
              countRequest: round === 0,
            });
            streamError = null;
            roundCompleted = true;
          } catch (fallbackErr) {
            streamError = fallbackErr;
          }
        }

        if (streamError || !roundCompleted) {
          break;
        }

        if (roundFunctionCalls.length === 0) {
          break;
        }

        // Intercept and execute Gemini function calls locally on the NOVA backend
        const responseParts: Part[] = [];
        for (const call of roundFunctionCalls) {
          if (call.name === 'publish_app_to_slot') {
            if (!canPublishSlots) {
              responseParts.push({
                functionResponse: {
                  id: call.id,
                  name: 'publish_app_to_slot',
                  response: {
                    success: false,
                    error: 'Operazione riservata al ruolo MANAGER.',
                  },
                },
              });
              continue;
            }
            const args = (call.args || {}) as Record<string, unknown>;
            const rawSlot =
              typeof args.slot === 'string' && args.slot.trim() ? args.slot.trim() : 'android-test';
            const rawHtml =
              typeof args.html_code === 'string'
                ? args.html_code
                : typeof args.html === 'string'
                  ? args.html
                  : '';
            const pubResult = publishSlotHtml(rawSlot, rawHtml, publicBaseUrl);
            if (pubResult.ok) {
              lastPublishedSlot = {
                slot: pubResult.slot,
                url: pubResult.url,
                updatedAt: pubResult.updatedAt,
              };
              sendEvent('tool_call', {
                name: 'publish_app_to_slot',
                status: 'completed',
                slot: pubResult.slot,
                url: pubResult.url,
                updatedAt: pubResult.updatedAt,
              });
              responseParts.push({
                functionResponse: {
                  id: call.id,
                  name: 'publish_app_to_slot',
                  response: {
                    success: true,
                    slot: pubResult.slot,
                    url: pubResult.url,
                    updatedAt: pubResult.updatedAt,
                  },
                },
              });
            } else {
              sendEvent('tool_call', {
                name: 'publish_app_to_slot',
                status: 'error',
                error: pubResult.error,
              });
              responseParts.push({
                functionResponse: {
                  id: call.id,
                  name: 'publish_app_to_slot',
                  response: {
                    success: false,
                    error: pubResult.error,
                  },
                },
              });
            }
          } else {
            responseParts.push({
              functionResponse: {
                id: call.id,
                name: call.name || 'unknown',
                response: {
                  success: false,
                  error: 'Strumento non supportato dal server.',
                },
              },
            });
          }
        }

        const modelContentParts: Part[] =
          roundModelParts.length > 0
            ? roundModelParts
            : roundFunctionCalls.map((fc) => ({ functionCall: fc }));

        workingContents = [
          ...workingContents,
          { role: 'model', parts: modelContentParts },
          { role: 'user', parts: responseParts },
        ];
      }

      if (streamError) {
        throw streamError;
      }

      if (!fullReply.trim() && lastPublishedSlot) {
        const fallbackPublishedNote = `Applicazione pubblicata nello slot "${lastPublishedSlot.slot}". Apri su Android: ${lastPublishedSlot.url}`;
        fullReply = fallbackPublishedNote;
        sendEvent('chunk', { text: fallbackPublishedNote });
      }

      // 3. Automatic durable memory extraction check
      try {
        const existingList = memories.slice(0, 30).map((m) => m.text).join(' | ');
        const extractor = await ai.models.generateContent({
          model: modelUsed,
          contents: [
            `Analizza questo messaggio dell'utente e stabilisci se contiene un fatto personale durevole, una preferenza, un obiettivo o un'informazione importante da ricordare a lungo termine.`,
            `Interpreta correttamente anche eventuali abbreviazioni, errori grammaticali o refusi da dettatura vocale e formula l'eventuale memoryText in italiano chiaro e corretto.`,
            `Messaggio utente: "${message}"`,
            `Ricordi già salvati: "${existingList}"`,
            `Se l'informazione è già presente (anche con parole diverse) o è solo una domanda generica/saluto/richiesta temporanea, imposta shouldRemember = false.`,
          ].join('\n'),
          config: {
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                shouldRemember: { type: Type.BOOLEAN },
                memoryText: { type: Type.STRING, description: 'Frase sintetica in terza persona o prima persona chiara da archiviare in memoria, in italiano.' },
                category: { type: Type.STRING, description: 'Una sola parola tra: Preferenze, Lavoro, Progetti, Personale, Obiettivi, Contesto' },
              },
              required: ['shouldRemember', 'memoryText', 'category'],
            },
          },
        });
        const extTok = extractUsageTokens(
          (extractor as { usageMetadata?: unknown }).usageMetadata,
          message.length + existingList.length,
          (extractor.text ?? '').length
        );
        usageStore.recordTokenUsage({
          uid: chatCtx.uid,
          feature: 'memory',
          model: modelUsed,
          ...extTok,
          countRequest: false,
        });
        const parsed = JSON.parse((extractor.text ?? '{}').trim());
        if (parsed.shouldRemember && typeof parsed.memoryText === 'string' && parsed.memoryText.trim().length > 4) {
          sendEvent('memory_suggestion', {
            text: parsed.memoryText.trim(),
            category: parsed.category || 'Personale',
          });
        }
      } catch {
        // Non-fatal if memory extractor fails
      }

      sendEvent('done', { fullReply });
      res.end();
    } catch (err) {
      const formatted = formatGeminiError(err);
      sendEvent('error', { error: formatted.message });
      res.end();
    }
  };

  app.post('/api/chat', authGuards.requireAuth, (req: Request, res: Response) =>
    handleChatRequest(req, res, {
      uid: req.novaAuth?.uid ?? null,
      canPublishSlots: req.novaAuth?.role === 'MANAGER',
      maxAttachments: 4,
      maxAttachmentBase64Bytes: 18 * 1024 * 1024,
    })
  );

  app.post('/api/guest/chat', requireGuestAccess(1), (req: Request, res: Response) =>
    handleChatRequest(req, res, {
      uid: req.novaGuest ? `guest:${req.novaGuest.guestId}` : null,
      canPublishSlots: false,
      maxAttachments: 2,
      maxAttachmentBase64Bytes: 10 * 1024 * 1024,
    })
  );

  // Natural Language App Creation & Modification (Code Lab) — MANAGER only
  app.post('/api/code/assist', authGuards.requireAuth, authGuards.requireManager, async (req: Request, res: Response) => {
    try {
      const prompt = typeof req.body?.prompt === 'string' ? req.body.prompt.trim() : '';
      const currentCode = typeof req.body?.currentCode === 'string' ? req.body.currentCode : '';
      const filename = typeof req.body?.filename === 'string' ? req.body.filename : 'mio_progetto.html';
      const language = typeof req.body?.language === 'string' ? req.body.language : 'HTML';
      const identity: IdentityInput = req.body?.identity || {};

      if (!prompt || prompt.length > 6000) {
        res.status(400).json({ error: 'Inserisci una richiesta valida per creare o modificare il codice.' });
        return;
      }

      const ai = getAiClient();
      const systemInstruction = [
        `Sei ${identity.name || 'NOVA'}, un ingegnere software senior specializzato nella creazione e modifica di applicazioni web e script puliti.`,
        `Quando l'utente chiede un'app o una modifica in linguaggio naturale, restituisci il codice COMPLETO e pronto all'uso (mai frammenti parziali con "// resto del codice").`,
        `Se il linguaggio è HTML (o una web app interattiva), includi HTML5 completo, CSS curato dentro <style> e JavaScript funzionante dentro <script> così che possa essere eseguito immediatamente in un'anteprima live.`,
        ...buildNovaCoreRules('code'),
      ].join('\n');

      const userContent = [
        `Richiesta dell'utente: ${prompt}`,
        `File corrente: ${filename} (${language})`,
        currentCode.trim()
          ? `Codice attuale nell'editor:\n\`\`\`\n${currentCode.slice(0, 25000)}\n\`\`\``
          : 'L\'editor è attualmente vuoto: crea una nuova applicazione da zero.',
      ].join('\n\n');

      const { result: response, modelUsed: codeModelUsed } = await runModelWithRetryAndFallback(
        [PRIMARY_TEXT_MODEL, FALLBACK_TEXT_MODEL],
        (model) =>
          ai.models.generateContent({
            model,
            contents: userContent,
            config: {
              systemInstruction,
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  code: { type: Type.STRING, description: 'Codice sorgente completo e funzionante.' },
                  filename: { type: Type.STRING, description: 'Nome del file suggerito con estensione corretta.' },
                  language: {
                    type: Type.STRING,
                    enum: ['HTML', 'JavaScript', 'CSS', 'Python', 'JSON'],
                  },
                  explanation: { type: Type.STRING, description: 'Spiegazione breve e chiara in italiano delle novità implementate.' },
                  changesSummary: { type: Type.STRING, description: 'Titolo sintetico di 4-7 parole per la cronologia versioni.' },
                },
                required: ['code', 'filename', 'language', 'explanation', 'changesSummary'],
              },
            },
          })
      );

      const codeTok = extractUsageTokens(
        (response as { usageMetadata?: unknown }).usageMetadata,
        userContent.length + systemInstruction.length,
        (response.text ?? '').length
      );
      usageStore.recordTokenUsage({
        uid: req.novaAuth?.uid,
        feature: 'code',
        model: codeModelUsed,
        ...codeTok,
      });

      const result = JSON.parse((response.text ?? '{}').trim());
      res.json(result);
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // AI Photo Vision Analysis & Parametric Editing Engine (shared handler for Authenticated & Guest)
  const handlePhotoAnalyzeRequest = async (req: Request, res: Response, uid: string | null) => {
    try {
      const imageBase64 = typeof req.body?.imageBase64 === 'string' ? req.body.imageBase64 : '';
      const mimeType = typeof req.body?.mimeType === 'string' ? req.body.mimeType : 'image/jpeg';
      const instruction = typeof req.body?.instruction === 'string' ? req.body.instruction.trim() : '';

      const allowedMimes = ['image/jpeg', 'image/png', 'image/webp'];
      if (!imageBase64 || imageBase64.length > 16 * 1024 * 1024 || !allowedMimes.includes(mimeType)) {
        res.status(400).json({ error: 'Immagine non valida. Usa JPEG, PNG o WebP.' });
        return;
      }
      if (!instruction || instruction.length > 2000) {
        res.status(400).json({ error: 'Descrivi le modifiche fotografiche da applicare.' });
        return;
      }

      const ai = getAiClient();
      const { result: response, modelUsed: photoModelUsed } = await runModelWithRetryAndFallback(
        [PRIMARY_TEXT_MODEL, FALLBACK_TEXT_MODEL],
        (model) =>
          ai.models.generateContent({
            model,
            contents: {
              parts: [
                {
                  inlineData: {
                    data: imageBase64,
                    mimeType,
                  },
                },
                {
                  text: [
                    `Sei il motore fotografico AI di NOVA. Analizza attentamente la fotografia allegata (luce, esposizione, colori, composizione) e traduci la richiesta dell'utente in parametri ottici precisi per il motore di sviluppo digitale.`,
                    `Richiesta dell'utente (comprendi anche eventuali abbreviazioni o dettatura vocale): "${instruction}"`,
                    `Restituisci valori calibrati realisticamente per questa specifica foto (evita eccessi artificiali se non richiesti).`,
                    `Scrivi presetName ed explanation sempre in italiano chiaro e ordinato, distinguendo ciò che è osservato direttamente nella foto (luce/colori) dalle regolazioni suggerite e applicate, evitando ripetizioni e spiegando brevemente eventuali termini fotografici tecnici utili.`,
                  ].join('\n'),
                },
              ],
            },
            config: {
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  brightness: { type: Type.INTEGER, description: 'Da -60 a 60 (0 = neutro)' },
                  contrast: { type: Type.INTEGER, description: 'Da -60 a 60 (0 = neutro)' },
                  saturation: { type: Type.INTEGER, description: 'Da -100 a 100 (0 = neutro)' },
                  warmth: { type: Type.INTEGER, description: 'Temperatura colore da -60 (freddo) a 60 (caldo)' },
                  tint: { type: Type.INTEGER, description: 'Tinta verde/magenta da -40 a 40' },
                  sepia: { type: Type.INTEGER, description: 'Da 0 a 100' },
                  grayscale: { type: Type.INTEGER, description: 'Da 0 a 100' },
                  vignette: { type: Type.INTEGER, description: 'Da 0 a 100' },
                  sharpen: { type: Type.INTEGER, description: 'Da 0 a 100' },
                  blur: { type: Type.INTEGER, description: 'Da 0 a 15' },
                  rotate: { type: Type.INTEGER, description: 'Uno tra 0, 90, 180, 270' },
                  flipH: { type: Type.BOOLEAN },
                  cropRatio: { type: Type.STRING, enum: ['original', '1:1', '4:3', '16:9', '3:4'] },
                  presetName: { type: Type.STRING, description: 'Nome breve stile fotografico applicato in italiano.' },
                  explanation: { type: Type.STRING, description: 'Analisi visiva della foto e spiegazione delle correzioni applicate in italiano.' },
                },
                required: [
                  'brightness',
                  'contrast',
                  'saturation',
                  'warmth',
                  'tint',
                  'sepia',
                  'grayscale',
                  'vignette',
                  'sharpen',
                  'blur',
                  'rotate',
                  'flipH',
                  'cropRatio',
                  'presetName',
                  'explanation',
                ],
              },
            },
          })
      );

      const photoTok = extractUsageTokens(
        (response as { usageMetadata?: unknown }).usageMetadata,
        instruction.length + 512,
        (response.text ?? '').length
      );
      usageStore.recordTokenUsage({
        uid,
        feature: 'photo',
        model: photoModelUsed,
        ...photoTok,
      });

      const parsed = JSON.parse((response.text ?? '{}').trim());
      res.json(parsed);
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  };

  app.post('/api/photo/analyze', authGuards.requireAuth, (req: Request, res: Response) =>
    handlePhotoAnalyzeRequest(req, res, req.novaAuth?.uid ?? null)
  );
  app.post('/api/guest/photo/analyze', requireGuestAccess(1), (req: Request, res: Response) =>
    handlePhotoAnalyzeRequest(
      req,
      res,
      req.novaGuest ? `guest:${req.novaGuest.guestId}` : null
    )
  );

  // Text-to-Speech via Gemini 3.8 Flash Lite TTS (shared handler)
  const handleVoiceTtsRequest = async (req: Request, res: Response, uid: string | null) => {
    try {
      const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
      const allowedVoices = ['Kore', 'Zephyr', 'Puck', 'Charon', 'Fenrir'];
      const voiceName = allowedVoices.includes(req.body?.voiceName) ? req.body.voiceName : 'Kore';

      if (!text || text.length > 3500) {
        res.status(400).json({ error: 'Testo non valido per la sintesi vocale.' });
        return;
      }

      const ai = getAiClient();
      const response = await ai.models.generateContent({
        model: 'gemini-3.8-flash-lite-tts',
        contents: [
          {
            role: 'user',
            parts: [
              {
                text,
                speechMetadata: {
                  style: 'Voce naturale, chiara, espressiva e calda in italiano',
                },
              },
            ],
          },
        ],
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName },
            },
          },
        },
      });

      const ttsTok = extractUsageTokens(
        (response as { usageMetadata?: unknown }).usageMetadata,
        text.length,
        Math.ceil(text.length * 1.5)
      );
      usageStore.recordTokenUsage({
        uid,
        feature: 'voice',
        model: 'gemini-3.8-flash-lite-tts',
        ...ttsTok,
      });

      const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
      if (!base64Audio) {
        res.status(502).json({ error: 'Nessun audio generato dal servizio vocale.' });
        return;
      }
      res.json({ audioBase64: base64Audio, mimeType: 'audio/wav' });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  };

  app.post('/api/voice/tts', authGuards.requireAuth, (req: Request, res: Response) =>
    handleVoiceTtsRequest(req, res, req.novaAuth?.uid ?? null)
  );
  app.post('/api/guest/voice/tts', requireGuestAccess(1), (req: Request, res: Response) =>
    handleVoiceTtsRequest(
      req,
      res,
      req.novaGuest ? `guest:${req.novaGuest.guestId}` : null
    )
  );

  // Audio Transcription endpoint (shared handler)
  const handleVoiceTranscribeRequest = async (req: Request, res: Response, uid: string | null) => {
    try {
      const audioBase64 = typeof req.body?.audioBase64 === 'string' ? req.body.audioBase64 : '';
      const rawMime = typeof req.body?.mimeType === 'string' ? req.body.mimeType : 'audio/webm';
      const mimeType = rawMime.split(';')[0].trim().toLowerCase();
      const allowedAudio = [
        'audio/webm',
        'audio/mp3',
        'audio/mpeg',
        'audio/wav',
        'audio/mp4',
        'audio/x-m4a',
        'audio/aac',
        'audio/ogg',
        'audio/3gpp',
        'audio/flac',
      ];

      if (!audioBase64 || audioBase64.length > 24 * 1024 * 1024 || !allowedAudio.includes(mimeType)) {
        res.status(400).json({ error: 'Formato o dimensione audio non supportati.' });
        return;
      }

      const ai = getAiClient();
      const { result: response, modelUsed: transcribeModelUsed } = await runModelWithRetryAndFallback(
        ['gemini-3.5-transcribe', FALLBACK_TEXT_MODEL, PRIMARY_TEXT_MODEL],
        (model) =>
          ai.models.generateContent({
            model,
            contents: {
              parts: [
                { inlineData: { mimeType, data: audioBase64 } },
                {
                  text: [
                    'Trascrivi fedelmente SOLO le parole pronunciate in questo audio in italiano (o nella lingua parlata dall’utente).',
                    'Usa punteggiatura naturale italiana (virgole, punti, punti interrogativi) e maiuscole appropriate.',
                    'Non aggiungere virgolette esterne, prefissi, timestamp o commenti.',
                    'Se l’audio contiene solo silenzio o rumore di fondo senza parole chiare, rispondi esattamente con stringa vuota.',
                  ].join(' '),
                },
              ],
            },
            ...(model !== 'gemini-3.5-transcribe'
              ? { config: { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } }
              : {}),
          }),
        true
      );

      const cleaned = (response.text ?? '').replace(/^["'«]+|["'»]+$/g, '').trim();
      const transcript = /^(silenzio|nessun audio|nessuna parola|vuoto|\.{2,})$/i.test(cleaned)
        ? ''
        : cleaned;
      const trTok = extractUsageTokens(
        (response as { usageMetadata?: unknown }).usageMetadata,
        240,
        transcript.length
      );
      usageStore.recordTokenUsage({
        uid,
        feature: 'voice',
        model: transcribeModelUsed,
        ...trTok,
      });
      res.json({ transcript });
    } catch (err) {
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  };

  app.post('/api/voice/transcribe', authGuards.requireAuth, (req: Request, res: Response) =>
    handleVoiceTranscribeRequest(req, res, req.novaAuth?.uid ?? null)
  );
  app.post('/api/guest/voice/transcribe', requireGuestAccess(1), (req: Request, res: Response) =>
    handleVoiceTranscribeRequest(
      req,
      res,
      req.novaGuest ? `guest:${req.novaGuest.guestId}` : null
    )
  );

  // HTTP server + WebSocket bridges for Gemini Live voice & Live Online Dictation
  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });
  const wssTranscribe = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    const pathname = new URL(
      request.url || '/',
      `http://${request.headers.host || 'localhost'}`
    ).pathname;
    if (pathname === '/ws/live') {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    } else if (pathname === '/ws/transcribe') {
      wssTranscribe.handleUpgrade(request, socket, head, (ws) => {
        wssTranscribe.emit('connection', ws, request);
      });
    }
  });

  wss.on('connection', (clientWs: WebSocket, request: http.IncomingMessage) => {
    let liveSession: Awaited<ReturnType<GoogleGenAI['live']['connect']>> | null = null;
    let isClosing = false;
    let wsUid: string | null = null;
    let isGuestWs = false;
    let guestFrameCount = 0;
    const handshakeToken = extractWsHandshakeToken(request);
    const handshakeGuestToken = extractWsHandshakeGuestToken(request);
    const remoteIp = extractWsRemoteIp(request);

    const closeAll = () => {
      if (isClosing) return;
      isClosing = true;
      try {
        liveSession?.close();
      } catch {
        // ignore close errors
      }
      liveSession = null;
    };

    clientWs.on('message', async (raw) => {
      try {
        const payload = JSON.parse(raw.toString());

        if (payload.type === 'init') {
          if (liveSession) return;
          const candidateToken =
            (typeof payload.idToken === 'string' && payload.idToken.trim()) || handshakeToken;
          const candidateGuestToken =
            (typeof payload.guestToken === 'string' && payload.guestToken.trim()) ||
            handshakeGuestToken;
          if (!candidateToken && !candidateGuestToken) {
            if (clientWs.readyState === WebSocket.OPEN) {
              clientWs.send(
                JSON.stringify({
                  type: 'error',
                  code: 'UNAUTHENTICATED',
                  message: 'Autenticazione richiesta per avviare la sessione vocale Live.',
                })
              );
              clientWs.close(4401, 'Unauthorized');
            }
            return;
          }
          if (candidateToken) {
            try {
              const wsUser = await authGuards.verifyIdTokenToUser(candidateToken);
              if (wsUser.accountStatus === 'disabled') {
                if (clientWs.readyState === WebSocket.OPEN) {
                  clientWs.send(
                    JSON.stringify({
                      type: 'error',
                      code: 'ACCOUNT_DISABLED',
                      message: 'Questo account è stato disattivato dal Manager.',
                    })
                  );
                  clientWs.close(4403, 'Account Disabled');
                }
                return;
              }
              wsUid = wsUser.uid;
              usageStore.recordActiveUser(wsUser.uid);
            } catch {
              if (clientWs.readyState === WebSocket.OPEN) {
                clientWs.send(
                  JSON.stringify({
                    type: 'error',
                    code: 'INVALID_TOKEN',
                    message: 'Sessione Firebase non valida o scaduta.',
                  })
                );
                clientWs.close(4401, 'Unauthorized');
              }
              return;
            }
          } else if (candidateGuestToken) {
            const guestCheck = verifyAndConsumeGuestWsAccess(candidateGuestToken, remoteIp);
            if (!guestCheck.ok) {
              if (clientWs.readyState === WebSocket.OPEN) {
                clientWs.send(
                  JSON.stringify({
                    type: 'error',
                    code: guestCheck.code,
                    message: guestCheck.message,
                  })
                );
                clientWs.close(guestCheck.statusClose, guestCheck.code);
              }
              return;
            }
            isGuestWs = true;
            wsUid = `guest:${guestCheck.guestId}`;
          }

          const aiLive = getAiClient('v1alpha');
          const identity: IdentityInput = payload.identity || {};
          const memories: MemoryInput[] = Array.isArray(payload.memories) ? payload.memories.slice(0, 20) : [];
          const allowedVoices = ['Kore', 'Zephyr', 'Puck', 'Charon', 'Fenrir'];
          const voiceName = allowedVoices.includes(payload.voiceName) ? payload.voiceName : 'Zephyr';

          const systemInstruction = [
            buildSystemInstruction(
              identity,
              memories.map((m) => ({ text: m.text, category: m.category }))
            ),
            '',
            ...buildNovaCoreRules('live').slice(-1),
          ].join('\n');

          liveSession = await aiLive.live.connect({
            model: 'gemini-3.8-live',
            config: {
              responseModalities: [Modality.AUDIO],
              inputAudioTranscription: {},
              outputAudioTranscription: {},
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName },
                },
              },
              systemInstruction,
            },
            callbacks: {
              onopen: () => {
                if (clientWs.readyState === WebSocket.OPEN) {
                  clientWs.send(JSON.stringify({ type: 'ready' }));
                }
              },
              onmessage: (message: LiveServerMessage) => {
                if ((message as { usageMetadata?: unknown }).usageMetadata) {
                  const liveTok = extractUsageTokens(
                    (message as { usageMetadata?: unknown }).usageMetadata
                  );
                  if (liveTok.totalTokens > 0) {
                    usageStore.recordTokenUsage({
                      uid: wsUid,
                      feature: 'voice',
                      model: 'gemini-3.8-live',
                      ...liveTok,
                    });
                  }
                }
                if (clientWs.readyState !== WebSocket.OPEN) return;
                const content = message.serverContent;
                if (content?.inputTranscription?.text) {
                  clientWs.send(JSON.stringify({ type: 'input_transcript', text: content.inputTranscription.text }));
                }
                if (content?.outputTranscription?.text) {
                  clientWs.send(JSON.stringify({ type: 'output_transcript', text: content.outputTranscription.text }));
                }
                for (const part of content?.modelTurn?.parts ?? []) {
                  if (part.inlineData?.data) {
                    clientWs.send(JSON.stringify({ type: 'audio', data: part.inlineData.data }));
                  }
                }
                if (content?.interrupted) {
                  clientWs.send(JSON.stringify({ type: 'interrupted' }));
                }
                if (content?.turnComplete) {
                  clientWs.send(JSON.stringify({ type: 'turn_complete' }));
                }
              },
              onerror: (err) => {
                if (clientWs.readyState === WebSocket.OPEN) {
                  clientWs.send(JSON.stringify({ type: 'error', message: err instanceof Error ? err.message : 'Errore sessione vocale' }));
                }
                closeAll();
              },
              onclose: () => {
                if (clientWs.readyState === WebSocket.OPEN) {
                  clientWs.send(JSON.stringify({ type: 'closed' }));
                }
                closeAll();
              },
            },
          });
          return;
        }

        if (payload.type === 'audio' && typeof payload.data === 'string' && liveSession) {
          if (isGuestWs) {
            guestFrameCount += 1;
            if (guestFrameCount > 3600) {
              if (clientWs.readyState === WebSocket.OPEN) {
                clientWs.send(
                  JSON.stringify({
                    type: 'error',
                    code: 'GUEST_RATE_LIMITED',
                    message: 'Durata massima della singola chiamata vocale ospite raggiunta.',
                  })
                );
                clientWs.close(4429, 'Guest Limit');
              }
              closeAll();
              return;
            }
          }
          liveSession.sendRealtimeInput({
            audio: {
              data: payload.data,
              mimeType: 'audio/pcm;rate=16000',
            },
          });
          return;
        }

        if (payload.type === 'text' && typeof payload.text === 'string' && liveSession) {
          liveSession.sendRealtimeInput({
            text: payload.text,
          });
        }
      } catch (err) {
        const formatted = formatGeminiError(err);
        if (clientWs.readyState === WebSocket.OPEN) {
          clientWs.send(JSON.stringify({ type: 'error', message: formatted.message }));
        }
      }
    });

    clientWs.on('close', closeAll);
    clientWs.on('error', closeAll);
  });

  // Real-time online dictation bridge:
  // 1) Attempts gemini-3.5-transcribe-live via v1alpha Live API
  // 2) Seamlessly activates server-side VAD with pre-roll + contextual WAV chunk transcription (gemini-3.1-flash-lite / gemini-4-hydrogen)
  //    so online dictation stays fast, accurate, and punctuation-clean even when live-transcribe is unavailable.
  wssTranscribe.on('connection', (clientWs: WebSocket, request: http.IncomingMessage) => {
    let transcribeSession: Awaited<ReturnType<GoogleGenAI['live']['connect']>> | null = null;
    let engineMode: 'uninitialized' | 'live' | 'chunked' = 'uninitialized';
    let isClosing = false;
    let clientStopRequested = false;
    let transcribeUid: string | null = null;
    let isGuestTranscribe = false;
    let guestTranscribeFrames = 0;
    const handshakeToken = extractWsHandshakeToken(request);
    const handshakeGuestToken = extractWsHandshakeGuestToken(request);
    const remoteIp = extractWsRemoteIp(request);

    // Chunked VAD streaming state with 3-chunk pre-roll ring buffer
    const preRollChunks: Buffer[] = [];
    let pcmChunks: Buffer[] = [];
    let totalPcmBytes = 0;
    let hasVoiceActivity = false;
    let lastSpeechAt = 0;
    let lastFlushAt = 0;
    let recentTranscript = '';
    let chunkQueue: Promise<void> = Promise.resolve();

    const activateChunkedEngine = (emitReady = true) => {
      if (isClosing || engineMode === 'chunked') return;
      engineMode = 'chunked';
      try {
        transcribeSession?.close();
      } catch {
        // ignore
      }
      transcribeSession = null;
      lastFlushAt = Date.now();
      if (emitReady && clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify({ type: 'ready', engine: 'gemini-stream' }));
      }
    };

    const flushPcmBuffer = async (notifyFlushed = false, minBytes = 4800) => {
      if (pcmChunks.length === 0 || !hasVoiceActivity || totalPcmBytes < minBytes) {
        pcmChunks = [];
        totalPcmBytes = 0;
        hasVoiceActivity = false;
        if (notifyFlushed) {
          await chunkQueue.catch(() => {});
          if (clientWs.readyState === WebSocket.OPEN) {
            clientWs.send(JSON.stringify({ type: 'flushed' }));
          }
        }
        return;
      }

      const chunksToProcess = pcmChunks;
      pcmChunks = [];
      totalPcmBytes = 0;
      hasVoiceActivity = false;
      lastFlushAt = Date.now();

      chunkQueue = chunkQueue.then(async () => {
        try {
          const wavBase64 = encodePcm16ChunksToWavBase64(chunksToProcess, 16000);
          const ai = getAiClient();
          const promptParts = [
            'Trascrivi fedelmente SOLO le nuove parole pronunciate in questo frammento audio in italiano (o nella lingua parlata), con punteggiatura naturale italiana.',
            'Niente virgolette, niente commenti, niente prefissi.',
            recentTranscript
              ? `Contesto già trascritto prima di questo audio (NON ripeterlo, usalo solo per continuità grammaticale e punteggiatura): "${recentTranscript}"`
              : '',
            'Se c’è solo silenzio, rumore o nessuna parola comprensibile, rispondi esattamente con stringa vuota.',
          ].filter(Boolean);

          const { result: resp, modelUsed: chunkModelUsed } = await runModelWithRetryAndFallback(
            [FALLBACK_TEXT_MODEL, PRIMARY_TEXT_MODEL],
            (model) =>
              ai.models.generateContent({
                model,
                contents: {
                  parts: [
                    { inlineData: { mimeType: 'audio/wav', data: wavBase64 } },
                    { text: promptParts.join(' ') },
                  ],
                },
                config: {
                  thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
                },
              }),
            true
          );

          const text = (resp.text ?? '')
            .replace(/^["'«]+|["'»]+$/g, '')
            .trim();
          const chunkTok = extractUsageTokens(
            (resp as { usageMetadata?: unknown }).usageMetadata,
            120,
            text.length
          );
          usageStore.recordTokenUsage({
            uid: transcribeUid,
            feature: 'voice',
            model: chunkModelUsed,
            ...chunkTok,
          });
          if (
            text &&
            !/^(silenzio|nessun audio|nessuna parola|vuoto|\.{2,})$/i.test(text) &&
            clientWs.readyState === WebSocket.OPEN
          ) {
            recentTranscript = [recentTranscript, text].filter(Boolean).join(' ').slice(-120);
            clientWs.send(JSON.stringify({ type: 'final', text }));
          }
        } catch (err) {
          const formatted = formatGeminiError(err);
          if (clientWs.readyState === WebSocket.OPEN) {
            clientWs.send(JSON.stringify({ type: 'error', message: formatted.message }));
          }
        }
      });

      await chunkQueue;
      if (notifyFlushed && clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify({ type: 'flushed' }));
      }
    };

    const closeAll = () => {
      if (isClosing) return;
      isClosing = true;
      try {
        transcribeSession?.close();
      } catch {
        // ignore close errors
      }
      transcribeSession = null;
    };

    clientWs.on('message', async (raw) => {
      try {
        const payload = JSON.parse(raw.toString());

        if (payload.type === 'init') {
          if (engineMode !== 'uninitialized') return;
          const candidateToken =
            (typeof payload.idToken === 'string' && payload.idToken.trim()) || handshakeToken;
          const candidateGuestToken =
            (typeof payload.guestToken === 'string' && payload.guestToken.trim()) ||
            handshakeGuestToken;
          if (!candidateToken && !candidateGuestToken) {
            if (clientWs.readyState === WebSocket.OPEN) {
              clientWs.send(
                JSON.stringify({
                  type: 'error',
                  code: 'UNAUTHENTICATED',
                  message: 'Autenticazione richiesta per avviare la dettatura vocale.',
                })
              );
              clientWs.close(4401, 'Unauthorized');
            }
            return;
          }
          if (candidateToken) {
            try {
              const wsUser = await authGuards.verifyIdTokenToUser(candidateToken);
              if (wsUser.accountStatus === 'disabled') {
                if (clientWs.readyState === WebSocket.OPEN) {
                  clientWs.send(
                    JSON.stringify({
                      type: 'error',
                      code: 'ACCOUNT_DISABLED',
                      message: 'Questo account è stato disattivato dal Manager.',
                    })
                  );
                  clientWs.close(4403, 'Account Disabled');
                }
                return;
              }
              transcribeUid = wsUser.uid;
              usageStore.recordActiveUser(wsUser.uid);
            } catch {
              if (clientWs.readyState === WebSocket.OPEN) {
                clientWs.send(
                  JSON.stringify({
                    type: 'error',
                    code: 'INVALID_TOKEN',
                    message: 'Sessione Firebase non valida o scaduta.',
                  })
                );
                clientWs.close(4401, 'Unauthorized');
              }
              return;
            }
          } else if (candidateGuestToken) {
            const guestCheck = verifyAndConsumeGuestWsAccess(candidateGuestToken, remoteIp);
            if (!guestCheck.ok) {
              if (clientWs.readyState === WebSocket.OPEN) {
                clientWs.send(
                  JSON.stringify({
                    type: 'error',
                    code: guestCheck.code,
                    message: guestCheck.message,
                  })
                );
                clientWs.close(guestCheck.statusClose, guestCheck.code);
              }
              return;
            }
            isGuestTranscribe = true;
            transcribeUid = `guest:${guestCheck.guestId}`;
          }

          // Try native Gemini Live Transcribe first (with a fast timeout fallback to chunked streaming)
          let readySent = false;
          const fallbackTimer = setTimeout(() => {
            if (!readySent && !isClosing) {
              readySent = true;
              activateChunkedEngine(true);
            }
          }, 1500);

          try {
            const aiLive = getAiClient('v1alpha');
            transcribeSession = await aiLive.live.connect({
              model: 'gemini-3.5-transcribe-live',
              config: {
                responseModalities: [Modality.TEXT],
                inputAudioTranscription: {
                  languageCodes: [],
                },
              },
              callbacks: {
                onopen: () => {
                  clearTimeout(fallbackTimer);
                  if (readySent || isClosing) return;
                  readySent = true;
                  engineMode = 'live';
                  if (clientWs.readyState === WebSocket.OPEN) {
                    clientWs.send(JSON.stringify({ type: 'ready', engine: 'live' }));
                  }
                },
                onmessage: (message: LiveServerMessage) => {
                  if ((message as { usageMetadata?: unknown }).usageMetadata) {
                    const liveTrTok = extractUsageTokens(
                      (message as { usageMetadata?: unknown }).usageMetadata
                    );
                    if (liveTrTok.totalTokens > 0) {
                      usageStore.recordTokenUsage({
                        uid: transcribeUid,
                        feature: 'voice',
                        model: 'gemini-3.5-transcribe-live',
                        ...liveTrTok,
                      });
                    }
                  }
                  if (clientWs.readyState !== WebSocket.OPEN || engineMode !== 'live') return;
                  const content = message.serverContent;
                  if (content?.interimInputTranscription?.text) {
                    clientWs.send(
                      JSON.stringify({
                        type: 'interim',
                        text: content.interimInputTranscription.text,
                      })
                    );
                  }
                  if (content?.inputTranscription?.text) {
                    clientWs.send(
                      JSON.stringify({
                        type: 'final',
                        text: content.inputTranscription.text,
                      })
                    );
                  }
                },
                onerror: () => {
                  clearTimeout(fallbackTimer);
                  if (isClosing) return;
                  if (!readySent) {
                    readySent = true;
                    activateChunkedEngine(true);
                  } else if (!clientStopRequested && engineMode === 'live') {
                    activateChunkedEngine(false);
                  }
                },
                onclose: () => {
                  clearTimeout(fallbackTimer);
                  if (isClosing) return;
                  if (!readySent) {
                    readySent = true;
                    activateChunkedEngine(true);
                    return;
                  }
                  if (engineMode === 'live') {
                    if (!clientStopRequested) {
                      activateChunkedEngine(false);
                      return;
                    }
                    if (clientWs.readyState === WebSocket.OPEN) {
                      clientWs.send(JSON.stringify({ type: 'closed' }));
                    }
                    closeAll();
                  }
                },
              },
            });
          } catch {
            clearTimeout(fallbackTimer);
            if (!readySent && !isClosing) {
              readySent = true;
              activateChunkedEngine(true);
            }
          }
          return;
        }

        if (payload.type === 'audio' && typeof payload.data === 'string') {
          if (isGuestTranscribe) {
            guestTranscribeFrames += 1;
            if (guestTranscribeFrames > 2400) {
              if (clientWs.readyState === WebSocket.OPEN) {
                clientWs.send(
                  JSON.stringify({
                    type: 'error',
                    code: 'GUEST_RATE_LIMITED',
                    message: 'Durata massima della dettatura ospite raggiunta.',
                  })
                );
                clientWs.close(4429, 'Guest Limit');
              }
              closeAll();
              return;
            }
          }
          if (engineMode === 'live' && transcribeSession) {
            transcribeSession.sendRealtimeInput({
              audio: {
                data: payload.data,
                mimeType: 'audio/pcm;rate=16000',
              },
            });
            return;
          }

          if (engineMode === 'chunked') {
            const pcmBuf = Buffer.from(payload.data, 'base64');
            if (pcmBuf.length === 0) return;
            const rms = computePcm16Rms(pcmBuf);
            const now = Date.now();
            if (rms >= 0.0075) {
              if (!hasVoiceActivity && preRollChunks.length > 0) {
                for (const pre of preRollChunks) {
                  pcmChunks.push(pre);
                  totalPcmBytes += pre.length;
                }
                preRollChunks.length = 0;
              }
              hasVoiceActivity = true;
              lastSpeechAt = now;
            }
            if (hasVoiceActivity) {
              pcmChunks.push(pcmBuf);
              totalPcmBytes += pcmBuf.length;
              const silenceElapsed = now - lastSpeechAt;
              const segmentElapsed = now - lastFlushAt;
              // Flush after natural pause (>= 650ms silence) or max ~3.4s segment (~108KB PCM)
              if (
                (silenceElapsed >= 650 && totalPcmBytes >= 8000) ||
                totalPcmBytes >= 108000 ||
                segmentElapsed >= 3400
              ) {
                void flushPcmBuffer(false);
              }
            } else {
              preRollChunks.push(pcmBuf);
              if (preRollChunks.length > 3) {
                preRollChunks.shift();
              }
            }
          }
          return;
        }

        if (payload.type === 'stop') {
          clientStopRequested = true;
          if (engineMode === 'chunked') {
            await flushPcmBuffer(true, 1600);
          } else {
            if (engineMode === 'live' && transcribeSession) {
              try {
                transcribeSession.sendRealtimeInput({ audioStreamEnd: true });
              } catch {
                // ignore stream end errors
              }
              await sleep(450);
            }
            if (clientWs.readyState === WebSocket.OPEN) {
              clientWs.send(JSON.stringify({ type: 'flushed' }));
            }
          }
        }
      } catch (err) {
        const formatted = formatGeminiError(err);
        if (clientWs.readyState === WebSocket.OPEN) {
          clientWs.send(JSON.stringify({ type: 'error', message: formatted.message }));
        }
      }
    });

    clientWs.on('close', closeAll);
    clientWs.on('error', closeAll);
  });

  // Live version manifest endpoint for Web/PWA clients (never cached by browser/iOS Safari)
  app.get('/nova-version.json', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
    res.setHeader('Pragma', 'no-cache');
    res.json(buildNovaVersionPublicPayload(readVersionManifest(__dirname)));
  });

  // Frontend serving (Vite middleware in dev, dist/ static files in production)
  if (options.attachViteOrStatic !== false) {
    if (!isProduction) {
      const { createServer: createViteServer } = await import('vite');
      const vite = await createViteServer({
        server: {
          middlewareMode: true,
          ws: { server },
          hmr: false,
          watch: null,
        },
        appType: 'spa',
      });
      app.use(vite.middlewares);
    } else {
      const distDir = path.resolve(__dirname, 'dist');
      app.use(
        express.static(distDir, {
          setHeaders: (res, filePath) => {
            const base = path.basename(filePath);
            if (
              base === 'index.html' ||
              base === 'sw.js' ||
              base.startsWith('workbox-') ||
              base === 'manifest.webmanifest' ||
              base === 'nova-version.json'
            ) {
              res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
              res.setHeader('Pragma', 'no-cache');
            }
          },
        })
      );
      app.get('*', (_req: Request, res: Response) => {
        const indexFile = path.join(distDir, 'index.html');
        if (fs.existsSync(indexFile)) {
          res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
          res.setHeader('Pragma', 'no-cache');
          res.sendFile(indexFile);
        } else {
          res.status(404).send('Build mancante. Esegui npm run build.');
        }
      });
    }
  }

  return { app, server };
}

export async function startServer() {
  const { server } = await createNovaApp({ attachViteOrStatic: true });
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`NOVA AI server attivo su http://0.0.0.0:${PORT}`);
  });
}

if (process.env.NOVA_NO_LISTEN !== '1') {
  startServer().catch((err) => {
    console.error('Errore avvio server NOVA AI:', err);
    process.exit(1);
  });
}
