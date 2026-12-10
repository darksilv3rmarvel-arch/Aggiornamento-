import type { Express, Request, Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AccountDirectoryStore, createAuthGuards } from './firebase-auth-middleware.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export type UsageFeature = 'chat' | 'voice' | 'photo' | 'code' | 'memory';

export type ApiEndpointGroup =
  | 'ai'
  | 'auth'
  | 'admin'
  | 'releases'
  | 'github'
  | 'telemetry'
  | 'health';

export type FirestoreCollectionKey =
  | 'users'
  | 'userAccounts'
  | 'admins'
  | 'accountInvites'
  | 'appConfig'
  | 'appMeta'
  | 'adminMeta'
  | 'usageDaily';

const VALID_FIRESTORE_COLLECTIONS: ReadonlySet<FirestoreCollectionKey> = new Set([
  'users',
  'userAccounts',
  'admins',
  'accountInvites',
  'appConfig',
  'appMeta',
  'adminMeta',
  'usageDaily',
]);

export interface DailyUsageBucket {
  date: string; // YYYY-MM-DD
  activeUserIds: string[];
  aiRequests: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  byFeature: Record<UsageFeature, number>;
  byModel: Record<string, number>;
  apiCalls: number;
  apiErrors4xx: number;
  apiErrors5xx: number;
  apiLatencyTotalMs: number;
  byEndpointGroup: Record<ApiEndpointGroup, number>;
  firebaseReads: number;
  firebaseWrites: number;
  firebaseDeletes: number;
  byFirestoreCollection: Record<FirestoreCollectionKey, number>;
  updatedAt: string;
}

export interface DailyUsagePoint {
  date: string;
  activeUsers: number;
  aiRequests: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  byFeature: Record<UsageFeature, number>;
}

export interface MonitoringDailyPoint {
  date: string;
  activeUsers: number;
  apiCalls: number;
  apiErrors4xx: number;
  apiErrors5xx: number;
  avgLatencyMs: number;
  firebaseReads: number;
  firebaseWrites: number;
  firebaseDeletes: number;
  firebaseTotalOps: number;
  byEndpointGroup: Record<ApiEndpointGroup, number>;
}

export interface ManagerActivityEvent {
  id: string;
  timestamp: string;
  uid?: string | null;
  email?: string | null;
  role?: 'MANAGER' | 'USER' | null;
  category: 'api' | 'ai' | 'auth' | 'firebase' | 'admin';
  action: string;
  endpoint?: string | null;
  statusCode?: number | null;
  durationMs?: number | null;
}

export interface ManagerMonitoringPayload {
  ok: true;
  rangeDays: number;
  generatedAt: string;
  sparkDailyLimits: {
    reads: number;
    writes: number;
    deletes: number;
  };
  series: MonitoringDailyPoint[];
  summary: {
    todayActiveUsers: number;
    todayApiCalls: number;
    todayApiErrors: number;
    todayAvgLatencyMs: number;
    todayFirebaseReads: number;
    todayFirebaseWrites: number;
    todayFirebaseDeletes: number;
    totalApiCallsInRange: number;
    totalApiErrorsInRange: number;
    avgLatencyMsInRange: number;
    totalFirebaseReadsInRange: number;
    totalFirebaseWritesInRange: number;
    totalFirebaseDeletesInRange: number;
    byEndpointGroup: Record<ApiEndpointGroup, number>;
    byFirestoreCollection: Record<FirestoreCollectionKey, number>;
  };
  recentActivities: ManagerActivityEvent[];
}

export interface UsageStatisticsPayload {
  ok: true;
  rangeDays: number;
  generatedAt: string;
  series: DailyUsagePoint[];
  summary: {
    todayActiveUsers: number;
    todayTokens: number;
    todayRequests: number;
    uniqueActiveUsersInRange: number;
    totalAiRequests: number;
    totalPromptTokens: number;
    totalCompletionTokens: number;
    totalTokens: number;
    avgTokensPerRequest: number;
    peakActiveUsersDay: { date: string; activeUsers: number } | null;
    peakTokensDay: { date: string; totalTokens: number } | null;
    byFeature: Record<UsageFeature, number>;
    byModel: Array<{ model: string; tokens: number }>;
  };
}

export function getRomeDateKey(input?: Date | string): string {
  const date = input instanceof Date ? input : input ? new Date(input) : new Date();
  if (Number.isNaN(date.getTime())) {
    return getRomeDateKey(new Date());
  }
  try {
    const formatted = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Rome',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(date);
    if (/^\d{4}-\d{2}-\d{2}$/.test(formatted)) {
      return formatted;
    }
  } catch {
    // fallback to UTC date string
  }
  return date.toISOString().slice(0, 10);
}

export function listRecentDateKeys(days: number, endDate = new Date()): string[] {
  const clamped = Math.min(90, Math.max(1, Math.floor(days)));
  const keys: string[] = [];
  const seen = new Set<string>();
  // Step backwards in UTC days by 24h increments anchored at noon UTC so DST shifts never skip a day
  const todayKey = getRomeDateKey(endDate);
  const [y, m, d] = todayKey.split('-').map(Number);
  const anchorUtc = Date.UTC(y, m - 1, d, 12, 0, 0);

  for (let i = clamped - 1; i >= 0; i--) {
    const dt = new Date(anchorUtc - i * 86_400_000);
    const key = dt.toISOString().slice(0, 10);
    if (!seen.has(key)) {
      seen.add(key);
      keys.push(key);
    }
  }
  return keys;
}

function emptyFeatureMap(): Record<UsageFeature, number> {
  return {
    chat: 0,
    voice: 0,
    photo: 0,
    code: 0,
    memory: 0,
  };
}

function emptyEndpointGroupMap(): Record<ApiEndpointGroup, number> {
  return {
    ai: 0,
    auth: 0,
    admin: 0,
    releases: 0,
    github: 0,
    telemetry: 0,
    health: 0,
  };
}

function emptyFirestoreCollectionMap(): Record<FirestoreCollectionKey, number> {
  return {
    users: 0,
    userAccounts: 0,
    admins: 0,
    accountInvites: 0,
    appConfig: 0,
    appMeta: 0,
    adminMeta: 0,
    usageDaily: 0,
  };
}

function sanitizeCount(val: unknown): number {
  const num = Number(val);
  if (!Number.isFinite(num) || num <= 0) return 0;
  return Math.floor(num);
}

export function classifyApiEndpointGroup(pathname: string): ApiEndpointGroup {
  if (
    pathname.startsWith('/api/chat') ||
    pathname.startsWith('/api/photo') ||
    pathname.startsWith('/api/voice') ||
    pathname.startsWith('/api/memories') ||
    pathname.startsWith('/api/code') ||
    pathname.startsWith('/api/memory') ||
    pathname.startsWith('/api/ai') ||
    pathname.startsWith('/api/guest/chat') ||
    pathname.startsWith('/api/guest/photo') ||
    pathname.startsWith('/api/guest/voice') ||
    pathname.startsWith('/api/guest/memories')
  ) {
    return 'ai';
  }
  if (
    pathname.startsWith('/api/auth') ||
    pathname.startsWith('/api/guest/session') ||
    pathname.startsWith('/api/app-config') ||
    pathname.startsWith('/api/public')
  ) {
    return 'auth';
  }
  if (pathname.startsWith('/api/admin')) {
    return 'admin';
  }
  if (pathname.startsWith('/api/release') || pathname.startsWith('/api/publish')) {
    return 'releases';
  }
  if (pathname.startsWith('/api/github')) {
    return 'github';
  }
  if (pathname.startsWith('/api/telemetry')) {
    return 'telemetry';
  }
  return 'health';
}

export function describeApiAction(method: string, pathname: string): string {
  const upper = method.toUpperCase();
  if (pathname.startsWith('/api/guest/session')) return 'Avvio sessione Ospite locale';
  if (pathname.startsWith('/api/guest/chat')) return 'Messaggio Chat AI (Ospite)';
  if (pathname.startsWith('/api/guest/photo')) return 'Studio Foto AI (Ospite)';
  if (pathname.startsWith('/api/guest/voice')) return 'Sintesi / Trascrizione Voce (Ospite)';
  if (pathname.startsWith('/api/guest/memories')) return 'Indicizzazione Memoria (Ospite)';
  if (pathname.startsWith('/api/chat')) return 'Messaggio Chat AI';
  if (pathname.startsWith('/api/photo')) return 'Elaborazione Studio Foto AI';
  if (pathname.startsWith('/api/code')) return 'Generazione / Analisi Code Lab';
  if (pathname.startsWith('/api/memory')) return 'Estrazione Memoria Semantica';
  if (pathname.startsWith('/api/auth/me')) return 'Verifica ruolo & sessione';
  if (pathname.startsWith('/api/auth/session-sync')) return 'Sincronizzazione sessione utente';
  if (pathname.startsWith('/api/app-config')) return 'Lettura configurazione globale';
  if (pathname.startsWith('/api/public/signup-policy')) return 'Lettura policy registrazione';
  if (pathname.startsWith('/api/admin/users')) return 'Gestione account Manager';
  if (pathname.startsWith('/api/admin/config')) return 'Aggiornamento config globale';
  if (pathname.startsWith('/api/admin/updates')) return 'Gestione release APK Manager';
  if (pathname.startsWith('/api/admin/usage-stats')) return 'Lettura statistiche utilizzo';
  if (pathname.startsWith('/api/admin/monitoring')) return 'Monitoraggio API & Quote Firebase';
  if (pathname.startsWith('/api/admin/overview')) return 'Panoramica amministrativa';
  if (pathname.startsWith('/api/release/android')) return 'Controllo / Download APK';
  if (pathname.startsWith('/api/publish')) return upper === 'POST' ? 'Pubblicazione slot test' : 'Elenco slot test';
  if (pathname.startsWith('/api/github')) return 'Operazione integrazione GitHub';
  if (pathname.startsWith('/api/health')) return 'Controllo stato server';
  return `${upper} ${pathname}`;
}

export function extractUsageTokens(
  usageMetadata: unknown,
  fallbackInputChars = 0,
  fallbackOutputChars = 0
): { promptTokens: number; completionTokens: number; totalTokens: number } {
  if (usageMetadata && typeof usageMetadata === 'object') {
    const meta = usageMetadata as Record<string, unknown>;
    const promptTokens = sanitizeCount(meta.promptTokenCount);
    const candidates = sanitizeCount(meta.candidatesTokenCount);
    const response = sanitizeCount(meta.responseTokenCount);
    const thoughts = sanitizeCount(meta.thoughtsTokenCount);
    const completionTokens = Math.max(candidates, response) + thoughts;
    const rawTotal = sanitizeCount(meta.totalTokenCount);
    const totalTokens = Math.max(rawTotal, promptTokens + completionTokens);
    if (totalTokens > 0) {
      return {
        promptTokens: promptTokens || Math.max(0, totalTokens - completionTokens),
        completionTokens,
        totalTokens,
      };
    }
  }

  const estPrompt = fallbackInputChars > 0 ? Math.max(1, Math.ceil(fallbackInputChars / 4)) : 0;
  const estCompletion = fallbackOutputChars > 0 ? Math.max(1, Math.ceil(fallbackOutputChars / 4)) : 0;
  return {
    promptTokens: estPrompt,
    completionTokens: estCompletion,
    totalTokens: estPrompt + estCompletion,
  };
}

export class UsageAnalyticsStore {
  private readonly dirPath: string;
  private readonly filePath: string;
  private buckets: Record<string, DailyUsageBucket>;
  private recentActivities: ManagerActivityEvent[];

  constructor(rootDir = __dirname, storeDirOverride?: string) {
    this.dirPath = storeDirOverride || path.resolve(rootDir, '.nova-server-data');
    this.filePath = path.join(this.dirPath, 'usage-stats.json');
    const loaded = this.load();
    this.buckets = loaded.buckets;
    this.recentActivities = loaded.recentActivities;
  }

  private load(): {
    buckets: Record<string, DailyUsageBucket>;
    recentActivities: ManagerActivityEvent[];
  } {
    try {
      if (!fs.existsSync(this.filePath)) return { buckets: {}, recentActivities: [] };
      const parsed = JSON.parse(fs.readFileSync(this.filePath, 'utf8')) as {
        buckets?: Record<string, Partial<DailyUsageBucket>>;
        recentActivities?: Array<Partial<ManagerActivityEvent>>;
      };
      const clean: Record<string, DailyUsageBucket> = {};
      if (parsed?.buckets && typeof parsed.buckets === 'object') {
        for (const [dateKey, raw] of Object.entries(parsed.buckets)) {
          if (!/^\d{4}-\d{2}-\d{2}$/.test(dateKey) || !raw || typeof raw !== 'object') continue;
          const activeIds = Array.isArray(raw.activeUserIds)
            ? Array.from(
                new Set(
                  raw.activeUserIds
                    .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
                    .map((id) => id.trim().slice(0, 128))
                )
              )
            : [];
          const rawFeat = (raw.byFeature || {}) as Partial<Record<UsageFeature, unknown>>;
          const byFeature: Record<UsageFeature, number> = {
            chat: sanitizeCount(rawFeat.chat),
            voice: sanitizeCount(rawFeat.voice),
            photo: sanitizeCount(rawFeat.photo),
            code: sanitizeCount(rawFeat.code),
            memory: sanitizeCount(rawFeat.memory),
          };
          const byModel: Record<string, number> = {};
          if (raw.byModel && typeof raw.byModel === 'object') {
            for (const [modelName, count] of Object.entries(raw.byModel)) {
              const cleanModel = modelName.trim().slice(0, 80);
              const cleanCount = sanitizeCount(count);
              if (cleanModel && cleanCount > 0) {
                byModel[cleanModel] = cleanCount;
              }
            }
          }
          const rawEp = (raw.byEndpointGroup || {}) as Partial<Record<ApiEndpointGroup, unknown>>;
          const byEndpointGroup: Record<ApiEndpointGroup, number> = {
            ai: sanitizeCount(rawEp.ai),
            auth: sanitizeCount(rawEp.auth),
            admin: sanitizeCount(rawEp.admin),
            releases: sanitizeCount(rawEp.releases),
            github: sanitizeCount(rawEp.github),
            telemetry: sanitizeCount(rawEp.telemetry),
            health: sanitizeCount(rawEp.health),
          };
          const rawFs = (raw.byFirestoreCollection || {}) as Partial<
            Record<FirestoreCollectionKey, unknown>
          >;
          const byFirestoreCollection: Record<FirestoreCollectionKey, number> = {
            users: sanitizeCount(rawFs.users),
            userAccounts: sanitizeCount(rawFs.userAccounts),
            admins: sanitizeCount(rawFs.admins),
            accountInvites: sanitizeCount(rawFs.accountInvites),
            appConfig: sanitizeCount(rawFs.appConfig),
            appMeta: sanitizeCount(rawFs.appMeta),
            adminMeta: sanitizeCount(rawFs.adminMeta),
            usageDaily: sanitizeCount(rawFs.usageDaily),
          };

          clean[dateKey] = {
            date: dateKey,
            activeUserIds: activeIds,
            aiRequests: sanitizeCount(raw.aiRequests),
            promptTokens: sanitizeCount(raw.promptTokens),
            completionTokens: sanitizeCount(raw.completionTokens),
            totalTokens: sanitizeCount(raw.totalTokens),
            byFeature,
            byModel,
            apiCalls: sanitizeCount(raw.apiCalls),
            apiErrors4xx: sanitizeCount(raw.apiErrors4xx),
            apiErrors5xx: sanitizeCount(raw.apiErrors5xx),
            apiLatencyTotalMs: sanitizeCount(raw.apiLatencyTotalMs),
            byEndpointGroup,
            firebaseReads: sanitizeCount(raw.firebaseReads),
            firebaseWrites: sanitizeCount(raw.firebaseWrites),
            firebaseDeletes: sanitizeCount(raw.firebaseDeletes),
            byFirestoreCollection,
            updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : new Date().toISOString(),
          };
        }
      }

      const cleanEvents: ManagerActivityEvent[] = [];
      if (Array.isArray(parsed?.recentActivities)) {
        for (const item of parsed.recentActivities.slice(0, 120)) {
          if (!item || typeof item !== 'object' || typeof item.action !== 'string') continue;
          const cat = item.category;
          const validCat: ManagerActivityEvent['category'] =
            cat === 'ai' || cat === 'auth' || cat === 'firebase' || cat === 'admin'
              ? cat
              : 'api';
          cleanEvents.push({
            id: typeof item.id === 'string' ? item.id.slice(0, 64) : `evt_${cleanEvents.length}`,
            timestamp:
              typeof item.timestamp === 'string' ? item.timestamp : new Date().toISOString(),
            uid: typeof item.uid === 'string' ? item.uid.slice(0, 128) : null,
            email: typeof item.email === 'string' ? item.email.slice(0, 180) : null,
            role: item.role === 'MANAGER' || item.role === 'USER' ? item.role : null,
            category: validCat,
            action: item.action.slice(0, 180),
            endpoint: typeof item.endpoint === 'string' ? item.endpoint.slice(0, 120) : null,
            statusCode: typeof item.statusCode === 'number' ? item.statusCode : null,
            durationMs: typeof item.durationMs === 'number' ? item.durationMs : null,
          });
        }
      }

      return { buckets: clean, recentActivities: cleanEvents };
    } catch {
      return { buckets: {}, recentActivities: [] };
    }
  }

  private pruneOldBuckets(): void {
    const keepKeys = new Set(listRecentDateKeys(90));
    for (const key of Object.keys(this.buckets)) {
      if (!keepKeys.has(key)) {
        delete this.buckets[key];
      }
    }
    if (this.recentActivities.length > 120) {
      this.recentActivities = this.recentActivities.slice(0, 120);
    }
  }

  private persist(): void {
    this.pruneOldBuckets();
    fs.mkdirSync(this.dirPath, { recursive: true });
    const tmp = `${this.filePath}.tmp`;
    fs.writeFileSync(
      tmp,
      JSON.stringify(
        {
          buckets: this.buckets,
          recentActivities: this.recentActivities,
        },
        null,
        2
      ),
      'utf8'
    );
    fs.renameSync(tmp, this.filePath);
  }

  private ensureBucket(dateKey: string): DailyUsageBucket {
    const cleanKey = /^\d{4}-\d{2}-\d{2}$/.test(dateKey) ? dateKey : getRomeDateKey();
    if (!this.buckets[cleanKey]) {
      this.buckets[cleanKey] = {
        date: cleanKey,
        activeUserIds: [],
        aiRequests: 0,
        promptTokens: 0,
        completionTokens: 0,
        totalTokens: 0,
        byFeature: emptyFeatureMap(),
        byModel: {},
        apiCalls: 0,
        apiErrors4xx: 0,
        apiErrors5xx: 0,
        apiLatencyTotalMs: 0,
        byEndpointGroup: emptyEndpointGroupMap(),
        firebaseReads: 0,
        firebaseWrites: 0,
        firebaseDeletes: 0,
        byFirestoreCollection: emptyFirestoreCollectionMap(),
        updatedAt: new Date().toISOString(),
      };
    }
    return this.buckets[cleanKey];
  }

  private pushActivity(event: Omit<ManagerActivityEvent, 'id'>): void {
    const id = `evt_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    this.recentActivities.unshift({
      id,
      ...event,
    });
    if (this.recentActivities.length > 120) {
      this.recentActivities.length = 120;
    }
  }

  recordActiveUser(uid: string, dateKey = getRomeDateKey()): boolean {
    const cleanUid = typeof uid === 'string' ? uid.trim().slice(0, 128) : '';
    if (!cleanUid) return false;
    const bucket = this.ensureBucket(dateKey);
    if (bucket.activeUserIds.includes(cleanUid)) {
      return false;
    }
    bucket.activeUserIds.push(cleanUid);
    bucket.updatedAt = new Date().toISOString();
    this.persist();
    return true;
  }

  recordTokenUsage(input: {
    uid?: string | null;
    feature: UsageFeature;
    model?: string | null;
    promptTokens: number;
    completionTokens: number;
    totalTokens?: number;
    countRequest?: boolean;
    dateKey?: string;
  }): void {
    const dateKey =
      input.dateKey && /^\d{4}-\d{2}-\d{2}$/.test(input.dateKey)
        ? input.dateKey
        : getRomeDateKey();
    const bucket = this.ensureBucket(dateKey);
    let dirty = false;

    if (typeof input.uid === 'string' && input.uid.trim()) {
      const cleanUid = input.uid.trim().slice(0, 128);
      if (!bucket.activeUserIds.includes(cleanUid)) {
        bucket.activeUserIds.push(cleanUid);
        dirty = true;
      }
    }

    const prompt = sanitizeCount(input.promptTokens);
    const completion = sanitizeCount(input.completionTokens);
    const total = Math.max(sanitizeCount(input.totalTokens), prompt + completion);

    if (input.countRequest !== false) {
      bucket.aiRequests += 1;
      dirty = true;
    }

    if (total > 0) {
      bucket.promptTokens += prompt;
      bucket.completionTokens += completion;
      bucket.totalTokens += total;
      bucket.byFeature[input.feature] = (bucket.byFeature[input.feature] || 0) + total;
      const cleanModel = (input.model || '').trim().slice(0, 80);
      if (cleanModel) {
        bucket.byModel[cleanModel] = (bucket.byModel[cleanModel] || 0) + total;
      }
      dirty = true;
    }

    if (dirty) {
      bucket.updatedAt = new Date().toISOString();
      this.persist();
    }
  }

  recordApiCall(input: {
    method: string;
    pathname: string;
    statusCode: number;
    durationMs: number;
    uid?: string | null;
    email?: string | null;
    role?: 'MANAGER' | 'USER' | null;
    logActivity?: boolean;
    dateKey?: string;
  }): void {
    const dateKey =
      input.dateKey && /^\d{4}-\d{2}-\d{2}$/.test(input.dateKey)
        ? input.dateKey
        : getRomeDateKey();
    const bucket = this.ensureBucket(dateKey);

    if (typeof input.uid === 'string' && input.uid.trim()) {
      const cleanUid = input.uid.trim().slice(0, 128);
      if (!bucket.activeUserIds.includes(cleanUid)) {
        bucket.activeUserIds.push(cleanUid);
      }
    }

    const group = classifyApiEndpointGroup(input.pathname);
    bucket.apiCalls += 1;
    bucket.byEndpointGroup[group] = (bucket.byEndpointGroup[group] || 0) + 1;

    const status = Math.floor(Number(input.statusCode) || 0);
    if (status >= 400 && status < 500) {
      bucket.apiErrors4xx += 1;
    } else if (status >= 500) {
      bucket.apiErrors5xx += 1;
    }
    const latency = Math.min(120_000, Math.max(0, Math.round(Number(input.durationMs) || 0)));
    bucket.apiLatencyTotalMs += latency;

    if (input.logActivity !== false) {
      const category: ManagerActivityEvent['category'] =
        group === 'ai'
          ? 'ai'
          : group === 'auth'
            ? 'auth'
            : group === 'admin'
              ? 'admin'
              : 'api';
      this.pushActivity({
        timestamp: new Date().toISOString(),
        uid: input.uid ?? null,
        email: input.email ?? null,
        role: input.role ?? null,
        category,
        action: describeApiAction(input.method, input.pathname),
        endpoint: `${input.method.toUpperCase()} ${input.pathname}`.slice(0, 120),
        statusCode: status,
        durationMs: latency,
      });
    }

    bucket.updatedAt = new Date().toISOString();
    this.persist();
  }

  recordFirebaseQuota(input: {
    uid?: string | null;
    email?: string | null;
    role?: 'MANAGER' | 'USER' | null;
    reads?: number;
    writes?: number;
    deletes?: number;
    collections?: Partial<Record<FirestoreCollectionKey, number>>;
    dateKey?: string;
  }): void {
    const reads = Math.min(5000, sanitizeCount(input.reads));
    const writes = Math.min(5000, sanitizeCount(input.writes));
    const deletes = Math.min(5000, sanitizeCount(input.deletes));
    if (reads === 0 && writes === 0 && deletes === 0) return;

    const dateKey =
      input.dateKey && /^\d{4}-\d{2}-\d{2}$/.test(input.dateKey)
        ? input.dateKey
        : getRomeDateKey();
    const bucket = this.ensureBucket(dateKey);

    if (typeof input.uid === 'string' && input.uid.trim()) {
      const cleanUid = input.uid.trim().slice(0, 128);
      if (!bucket.activeUserIds.includes(cleanUid)) {
        bucket.activeUserIds.push(cleanUid);
      }
    }

    bucket.firebaseReads += reads;
    bucket.firebaseWrites += writes;
    bucket.firebaseDeletes += deletes;

    const touchedCollections: string[] = [];
    if (input.collections && typeof input.collections === 'object') {
      for (const [colKey, count] of Object.entries(input.collections)) {
        if (!VALID_FIRESTORE_COLLECTIONS.has(colKey as FirestoreCollectionKey)) continue;
        const cleanCount = Math.min(5000, sanitizeCount(count));
        if (cleanCount > 0) {
          const typedKey = colKey as FirestoreCollectionKey;
          bucket.byFirestoreCollection[typedKey] =
            (bucket.byFirestoreCollection[typedKey] || 0) + cleanCount;
          touchedCollections.push(`${typedKey}:${cleanCount}`);
        }
      }
    }

    const parts: string[] = [];
    if (reads > 0) parts.push(`${reads} letture`);
    if (writes > 0) parts.push(`${writes} scritture`);
    if (deletes > 0) parts.push(`${deletes} eliminazioni`);

    this.pushActivity({
      timestamp: new Date().toISOString(),
      uid: input.uid ?? null,
      email: input.email ?? null,
      role: input.role ?? null,
      category: 'firebase',
      action: `Operazioni Firestore (${parts.join(', ')})`,
      endpoint: touchedCollections.length > 0 ? touchedCollections.join(' · ').slice(0, 120) : 'Firestore SDK',
      statusCode: 200,
      durationMs: null,
    });

    bucket.updatedAt = new Date().toISOString();
    this.persist();
  }

  reconcileKnownLogins(users: Array<{ uid: string; lastLoginAt?: string }>): void {
    if (!Array.isArray(users) || users.length === 0) return;
    const keepKeys = new Set(listRecentDateKeys(90));
    let changed = false;
    for (const user of users) {
      if (!user?.uid || !user.lastLoginAt) continue;
      const dateKey = getRomeDateKey(user.lastLoginAt);
      if (!keepKeys.has(dateKey)) continue;
      const bucket = this.ensureBucket(dateKey);
      const cleanUid = user.uid.trim().slice(0, 128);
      if (cleanUid && !bucket.activeUserIds.includes(cleanUid)) {
        bucket.activeUserIds.push(cleanUid);
        bucket.updatedAt = new Date().toISOString();
        changed = true;
      }
    }
    if (changed) {
      this.persist();
    }
  }

  getStatistics(rangeDays = 14): UsageStatisticsPayload {
    const validRanges = [7, 14, 30];
    const normalizedRange = validRanges.includes(rangeDays) ? rangeDays : 14;
    const keys = listRecentDateKeys(normalizedRange);
    const todayKey = keys[keys.length - 1];

    const uniqueUids = new Set<string>();
    const totalByFeature = emptyFeatureMap();
    const totalByModel: Record<string, number> = {};

    let totalAiRequests = 0;
    let totalPromptTokens = 0;
    let totalCompletionTokens = 0;
    let totalTokens = 0;
    let peakActiveUsersDay: { date: string; activeUsers: number } | null = null;
    let peakTokensDay: { date: string; totalTokens: number } | null = null;

    const series: DailyUsagePoint[] = keys.map((dateKey) => {
      const bucket = this.buckets[dateKey];
      if (!bucket) {
        return {
          date: dateKey,
          activeUsers: 0,
          aiRequests: 0,
          promptTokens: 0,
          completionTokens: 0,
          totalTokens: 0,
          byFeature: emptyFeatureMap(),
        };
      }

      for (const uid of bucket.activeUserIds) {
        uniqueUids.add(uid);
      }

      const activeUsers = bucket.activeUserIds.length;
      totalAiRequests += bucket.aiRequests;
      totalPromptTokens += bucket.promptTokens;
      totalCompletionTokens += bucket.completionTokens;
      totalTokens += bucket.totalTokens;

      for (const feat of Object.keys(totalByFeature) as UsageFeature[]) {
        totalByFeature[feat] += bucket.byFeature[feat] || 0;
      }

      for (const [model, count] of Object.entries(bucket.byModel)) {
        totalByModel[model] = (totalByModel[model] || 0) + count;
      }

      if (activeUsers > 0 && (!peakActiveUsersDay || activeUsers > peakActiveUsersDay.activeUsers)) {
        peakActiveUsersDay = { date: dateKey, activeUsers };
      }
      if (
        bucket.totalTokens > 0 &&
        (!peakTokensDay || bucket.totalTokens > peakTokensDay.totalTokens)
      ) {
        peakTokensDay = { date: dateKey, totalTokens: bucket.totalTokens };
      }

      return {
        date: dateKey,
        activeUsers,
        aiRequests: bucket.aiRequests,
        promptTokens: bucket.promptTokens,
        completionTokens: bucket.completionTokens,
        totalTokens: bucket.totalTokens,
        byFeature: { ...bucket.byFeature },
      };
    });

    const todayPoint = series.find((p) => p.date === todayKey);
    const byModelSorted = Object.entries(totalByModel)
      .map(([model, tokens]) => ({ model, tokens }))
      .sort((a, b) => b.tokens - a.tokens)
      .slice(0, 6);

    return {
      ok: true,
      rangeDays: normalizedRange,
      generatedAt: new Date().toISOString(),
      series,
      summary: {
        todayActiveUsers: todayPoint?.activeUsers ?? 0,
        todayTokens: todayPoint?.totalTokens ?? 0,
        todayRequests: todayPoint?.aiRequests ?? 0,
        uniqueActiveUsersInRange: uniqueUids.size,
        totalAiRequests,
        totalPromptTokens,
        totalCompletionTokens,
        totalTokens,
        avgTokensPerRequest:
          totalAiRequests > 0 ? Math.round(totalTokens / totalAiRequests) : 0,
        peakActiveUsersDay,
        peakTokensDay,
        byFeature: totalByFeature,
        byModel: byModelSorted,
      },
    };
  }

  getMonitoringReport(rangeDays = 14): ManagerMonitoringPayload {
    const validRanges = [7, 14, 30];
    const normalizedRange = validRanges.includes(rangeDays) ? rangeDays : 14;
    const keys = listRecentDateKeys(normalizedRange);
    const todayKey = keys[keys.length - 1];

    const totalByEndpointGroup = emptyEndpointGroupMap();
    const totalByFirestoreCollection = emptyFirestoreCollectionMap();

    let totalApiCalls = 0;
    let totalApiErrors = 0;
    let totalLatencyMs = 0;
    let totalFirebaseReads = 0;
    let totalFirebaseWrites = 0;
    let totalFirebaseDeletes = 0;

    const series: MonitoringDailyPoint[] = keys.map((dateKey) => {
      const bucket = this.buckets[dateKey];
      if (!bucket) {
        return {
          date: dateKey,
          activeUsers: 0,
          apiCalls: 0,
          apiErrors4xx: 0,
          apiErrors5xx: 0,
          avgLatencyMs: 0,
          firebaseReads: 0,
          firebaseWrites: 0,
          firebaseDeletes: 0,
          firebaseTotalOps: 0,
          byEndpointGroup: emptyEndpointGroupMap(),
        };
      }

      const apiCalls = bucket.apiCalls;
      const err4 = bucket.apiErrors4xx;
      const err5 = bucket.apiErrors5xx;
      const avgLatencyMs = apiCalls > 0 ? Math.round(bucket.apiLatencyTotalMs / apiCalls) : 0;
      const reads = bucket.firebaseReads;
      const writes = bucket.firebaseWrites;
      const deletes = bucket.firebaseDeletes;

      totalApiCalls += apiCalls;
      totalApiErrors += err4 + err5;
      totalLatencyMs += bucket.apiLatencyTotalMs;
      totalFirebaseReads += reads;
      totalFirebaseWrites += writes;
      totalFirebaseDeletes += deletes;

      for (const group of Object.keys(totalByEndpointGroup) as ApiEndpointGroup[]) {
        totalByEndpointGroup[group] += bucket.byEndpointGroup[group] || 0;
      }
      for (const col of Object.keys(totalByFirestoreCollection) as FirestoreCollectionKey[]) {
        totalByFirestoreCollection[col] += bucket.byFirestoreCollection[col] || 0;
      }

      return {
        date: dateKey,
        activeUsers: bucket.activeUserIds.length,
        apiCalls,
        apiErrors4xx: err4,
        apiErrors5xx: err5,
        avgLatencyMs,
        firebaseReads: reads,
        firebaseWrites: writes,
        firebaseDeletes: deletes,
        firebaseTotalOps: reads + writes + deletes,
        byEndpointGroup: { ...bucket.byEndpointGroup },
      };
    });

    const todayPoint = series.find((p) => p.date === todayKey);

    return {
      ok: true,
      rangeDays: normalizedRange,
      generatedAt: new Date().toISOString(),
      sparkDailyLimits: {
        reads: 50_000,
        writes: 20_000,
        deletes: 20_000,
      },
      series,
      summary: {
        todayActiveUsers: todayPoint?.activeUsers ?? 0,
        todayApiCalls: todayPoint?.apiCalls ?? 0,
        todayApiErrors: (todayPoint?.apiErrors4xx ?? 0) + (todayPoint?.apiErrors5xx ?? 0),
        todayAvgLatencyMs: todayPoint?.avgLatencyMs ?? 0,
        todayFirebaseReads: todayPoint?.firebaseReads ?? 0,
        todayFirebaseWrites: todayPoint?.firebaseWrites ?? 0,
        todayFirebaseDeletes: todayPoint?.firebaseDeletes ?? 0,
        totalApiCallsInRange: totalApiCalls,
        totalApiErrorsInRange: totalApiErrors,
        avgLatencyMsInRange: totalApiCalls > 0 ? Math.round(totalLatencyMs / totalApiCalls) : 0,
        totalFirebaseReadsInRange: totalFirebaseReads,
        totalFirebaseWritesInRange: totalFirebaseWrites,
        totalFirebaseDeletesInRange: totalFirebaseDeletes,
        byEndpointGroup: totalByEndpointGroup,
        byFirestoreCollection: totalByFirestoreCollection,
      },
      recentActivities: this.recentActivities.slice(0, 60),
    };
  }
}

export function registerUsageAnalyticsRoutes(
  app: Express,
  guards: ReturnType<typeof createAuthGuards>,
  usageStore: UsageAnalyticsStore,
  accountStore: AccountDirectoryStore
): void {
  // MANAGER-ONLY: Daily Active Users & AI Token Consumption Statistics
  app.get(
    '/api/admin/usage-stats',
    guards.requireAuth,
    guards.requireManager,
    (req: Request, res: Response) => {
      const rawDays = Number(req.query.days);
      const rangeDays = rawDays === 7 ? 7 : rawDays === 30 ? 30 : 14;
      usageStore.reconcileKnownLogins(accountStore.listUsers());
      res.json(usageStore.getStatistics(rangeDays));
    }
  );

  // MANAGER-ONLY: API calls, User activities & Firebase Firestore quota monitoring
  app.get(
    '/api/admin/monitoring',
    guards.requireAuth,
    guards.requireManager,
    (req: Request, res: Response) => {
      const rawDays = Number(req.query.days);
      const rangeDays = rawDays === 7 ? 7 : rawDays === 30 ? 30 : 14;
      usageStore.reconcileKnownLogins(accountStore.listUsers());
      res.json(usageStore.getMonitoringReport(rangeDays));
    }
  );

  // AUTHENTICATED: Bounded telemetry intake for real client Firestore quota operations
  app.post(
    '/api/telemetry/firebase-quota',
    guards.requireAuth,
    (req: Request, res: Response) => {
      const user = req.novaAuth!;
      const rawCollections = req.body?.collections;
      const sanitizedCollections: Partial<Record<FirestoreCollectionKey, number>> = {};

      if (rawCollections && typeof rawCollections === 'object') {
        for (const [k, v] of Object.entries(rawCollections as Record<string, unknown>)) {
          if (VALID_FIRESTORE_COLLECTIONS.has(k as FirestoreCollectionKey)) {
            const count = Math.min(5000, sanitizeCount(v));
            if (count > 0) {
              sanitizedCollections[k as FirestoreCollectionKey] = count;
            }
          }
        }
      }

      usageStore.recordFirebaseQuota({
        uid: user.uid,
        email: user.email,
        role: user.role,
        reads: sanitizeCount(req.body?.reads),
        writes: sanitizeCount(req.body?.writes),
        deletes: sanitizeCount(req.body?.deletes),
        collections: sanitizedCollections,
      });

      res.json({ ok: true });
    }
  );
}
