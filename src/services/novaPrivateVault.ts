import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import type {
  NovaBackupVerificationSummary,
  NovaBrain,
  NovaChatSession,
  NovaLocalPreferences,
  NovaLocalWorkNote,
  NovaSavedFileEntry,
  NovaSyncSettings,
  NovaVaultAccessMode,
  NovaVaultExportPackage,
  NovaVaultStatus,
} from '../types/nova';
import { isNativePlatform, saveBlobFile } from '../utils/platform';

export const VAULT_ACCESS_MODE: NovaVaultAccessMode = 'LIMITED';
export const VAULT_ROOT_FOLDER = 'NOVA' as const;

const VAULT_SUBDIRS = [
  'NOVA',
  'NOVA/local_data',
  'NOVA/core_brain',
  'NOVA/sync_config',
  'NOVA/files',
] as const;

const PATHS = {
  chatHistory: 'NOVA/local_data/chat_history.json',
  localPreferences: 'NOVA/local_data/local_preferences.json',
  workPrivate: 'NOVA/local_data/work_private.json',
  savedFilesIndex: 'NOVA/local_data/saved_files_index.json',
  coreBrain: 'NOVA/core_brain/identity_memories.json',
  syncSettings: 'NOVA/sync_config/sync_settings.json',
} as const;

const IDB_NAME = 'NOVA_PRIVATE_VAULT_DB';
const IDB_STORE = 'nova_files';
const IDB_VERSION = 1;
const LS_FALLBACK_PREFIX = 'NOVA_VAULT_FILE_';

export function defaultLocalPreferences(): NovaLocalPreferences {
  return {
    preferredModel: 'auto',
    autoSpeak: false,
    autoSwitchOn503: true,
    dictationLanguage: 'it-IT',
    updatedAt: new Date().toISOString(),
  };
}

export function defaultSyncSettings(): NovaSyncSettings {
  return {
    accessMode: 'LIMITED',
    migrationStatus: 'pending_approval',
    syncCoreBrainToFirebase: true,
    syncProjectsTasksToFirebase: true,
    // Conversations and messages stay strictly on-device without auto-syncing to Firebase
    syncChatHistoryToFirebase: false,
    syncLocalPreferencesToFirebase: false,
    syncLocalWorkNotesToFirebase: false,
    syncPrivateFilesToFirebase: false,
    updatedAt: new Date().toISOString(),
  };
}

/**
 * Strictly confines all read/create/update/delete paths inside the private NOVA/ folder.
 * Rejects traversal (`..`), control characters, absolute OS paths, and outside directories.
 */
export function resolvePrivateNovaPath(rawPath: string): string {
  const cleaned = rawPath
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .trim();

  if (!cleaned || cleaned.includes('\0')) {
    throw new Error('Percorso file privato non valido.');
  }

  const parts = cleaned.split('/').filter(Boolean);
  if (parts.length === 0 || parts.some((seg) => seg === '.' || seg === '..')) {
    throw new Error('Accesso consentito esclusivamente all’interno della cartella privata NOVA.');
  }

  const normalized = parts[0] === VAULT_ROOT_FOLDER ? parts.join('/') : `${VAULT_ROOT_FOLDER}/${parts.join('/')}`;
  if (!normalized.startsWith(`${VAULT_ROOT_FOLDER}/`) && normalized !== VAULT_ROOT_FOLDER) {
    throw new Error('Modalità LIMITATA: operazione esterna alla cartella NOVA bloccata.');
  }
  return normalized;
}

function sanitizeFilename(name: string): string {
  const base = name
    .replace(/[/\\?%*:|"<>]/g, '_')
    .replace(/\s+/g, '_')
    .replace(/^\.+/, '')
    .slice(0, 96);
  return base || `file_${Date.now()}.txt`;
}

function utf8Size(str: string): number {
  return new TextEncoder().encode(str).length;
}

function base64ByteSize(b64: string): number {
  const clean = b64.replace(/=+$/, '');
  return Math.floor((clean.length * 3) / 4);
}

interface StoredWebRecord {
  path: string;
  data: string;
  encoding: 'utf8' | 'base64';
  size: number;
  updatedAt: string;
}

function openVaultDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB non disponibile'));
      return;
    }
    const req = indexedDB.open(IDB_NAME, IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE, { keyPath: 'path' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Errore apertura archivio IndexedDB'));
  });
}

async function idbGet(path: string): Promise<StoredWebRecord | null> {
  try {
    const db = await openVaultDb();
    return await new Promise<StoredWebRecord | null>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.get(path);
      req.onsuccess = () => resolve((req.result as StoredWebRecord) || null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    try {
      const raw = localStorage.getItem(`${LS_FALLBACK_PREFIX}${path}`);
      return raw ? (JSON.parse(raw) as StoredWebRecord) : null;
    } catch {
      return null;
    }
  }
}

async function idbPut(record: StoredWebRecord): Promise<void> {
  if (typeof indexedDB === 'undefined') {
    try {
      localStorage.setItem(`${LS_FALLBACK_PREFIX}${record.path}`, JSON.stringify(record));
      return;
    } catch (err) {
      throw new Error(
        err instanceof Error
          ? `Spazio browser esaurito durante il salvataggio locale (${err.message}).`
          : 'Spazio browser esaurito durante il salvataggio locale.'
      );
    }
  }

  const db = await openVaultDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    const store = tx.objectStore(IDB_STORE);
    const req = store.put(record);
    req.onsuccess = () => resolve();
    req.onerror = () =>
      reject(req.error || new Error('Errore scrittura archivio primario IndexedDB.'));
  });
}

async function idbDelete(path: string): Promise<void> {
  try {
    const db = await openVaultDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      const req = store.delete(path);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch {
    try {
      localStorage.removeItem(`${LS_FALLBACK_PREFIX}${path}`);
    } catch {
      // Ignore
    }
  }
}

async function idbTotalBytes(): Promise<number> {
  try {
    const db = await openVaultDb();
    return await new Promise<number>((resolve) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.getAll();
      req.onsuccess = () => {
        const items = (req.result as StoredWebRecord[]) || [];
        resolve(items.reduce((acc, item) => acc + (item.size || 0), 0));
      };
      req.onerror = () => resolve(0);
    });
  } catch {
    return 0;
  }
}

async function blobToString(blob: Blob, encoding: 'utf8' | 'base64'): Promise<string> {
  if (encoding === 'utf8') {
    return await blob.text();
  }
  return await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const s = typeof reader.result === 'string' ? reader.result : '';
      const idx = s.indexOf(',');
      resolve(idx >= 0 ? s.slice(idx + 1) : s);
    };
    reader.onerror = () => reject(reader.error || new Error('Errore lettura Blob'));
    reader.readAsDataURL(blob);
  });
}

async function ensureNativeFolders(): Promise<void> {
  if (!isNativePlatform()) return;
  for (const dir of VAULT_SUBDIRS) {
    const safeDir = resolvePrivateNovaPath(dir);
    try {
      await Filesystem.mkdir({
        path: safeDir,
        directory: Directory.Data,
        recursive: true,
      });
    } catch {
      // Directory already exists — safe to continue
    }
  }
}

async function writePrivateFile(
  rawPath: string,
  data: string,
  encoding: 'utf8' | 'base64'
): Promise<void> {
  const safePath = resolvePrivateNovaPath(rawPath);

  if (isNativePlatform()) {
    await Filesystem.writeFile({
      path: safePath,
      data,
      directory: Directory.Data,
      recursive: true,
      ...(encoding === 'utf8' ? { encoding: Encoding.UTF8 } : {}),
    });
    return;
  }

  await idbPut({
    path: safePath,
    data,
    encoding,
    size: encoding === 'utf8' ? utf8Size(data) : base64ByteSize(data),
    updatedAt: new Date().toISOString(),
  });
}

async function readPrivateFile(
  rawPath: string,
  encoding: 'utf8' | 'base64'
): Promise<string | null> {
  const safePath = resolvePrivateNovaPath(rawPath);

  if (isNativePlatform()) {
    try {
      const res = await Filesystem.readFile({
        path: safePath,
        directory: Directory.Data,
        ...(encoding === 'utf8' ? { encoding: Encoding.UTF8 } : {}),
      });
      if (typeof res.data === 'string') return res.data;
      return await blobToString(res.data, encoding);
    } catch {
      return null;
    }
  }

  const record = await idbGet(safePath);
  return record ? record.data : null;
}

async function deletePrivateFileRaw(rawPath: string): Promise<void> {
  const safePath = resolvePrivateNovaPath(rawPath);

  if (isNativePlatform()) {
    try {
      await Filesystem.deleteFile({
        path: safePath,
        directory: Directory.Data,
      });
    } catch {
      // Ignore if file already deleted
    }
    return;
  }

  await idbDelete(safePath);
}

async function readJsonFile<T>(rawPath: string): Promise<T | null> {
  const raw = await readPrivateFile(rawPath, 'utf8');
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

async function writeJsonFile(rawPath: string, payload: unknown): Promise<void> {
  await writePrivateFile(rawPath, JSON.stringify(payload, null, 2), 'utf8');
}

export function getActiveVaultDriver(): NovaVaultStatus['driver'] {
  if (isNativePlatform()) return 'android_private_data';
  return typeof indexedDB !== 'undefined' ? 'web_indexeddb' : 'web_localstorage';
}

export async function initializePrivateVault(): Promise<{
  driver: NovaVaultStatus['driver'];
  localPreferences: NovaLocalPreferences;
  workNotes: NovaLocalWorkNote[];
  savedFiles: NovaSavedFileEntry[];
  syncSettings: NovaSyncSettings;
  recoveredBrainFromVault: Partial<NovaBrain> | null;
}> {
  await ensureNativeFolders();

  const [existingPrefs, existingNotes, existingFiles, existingSync, existingChats, existingCore] =
    await Promise.all([
      readJsonFile<NovaLocalPreferences>(PATHS.localPreferences),
      readJsonFile<{ items: NovaLocalWorkNote[] }>(PATHS.workPrivate),
      readJsonFile<{ items: NovaSavedFileEntry[] }>(PATHS.savedFilesIndex),
      readJsonFile<NovaSyncSettings>(PATHS.syncSettings),
      readJsonFile<{
        chatSessions?: NovaBrain['chatSessions'];
        conversations?: NovaBrain['conversations'];
        activeChatId?: string;
      }>(PATHS.chatHistory),
      readJsonFile<{
        identity?: NovaBrain['identity'];
        memories?: NovaBrain['memories'];
        projects?: NovaBrain['projects'];
        tasks?: NovaBrain['tasks'];
        code?: string;
        filename?: string;
        language?: NovaBrain['language'];
        codeHistory?: NovaBrain['codeHistory'];
        photoRequest?: string;
      }>(PATHS.coreBrain),
    ]);

  const localPreferences = existingPrefs || defaultLocalPreferences();
  const workNotes = Array.isArray(existingNotes?.items) ? existingNotes.items : [];
  const savedFiles = Array.isArray(existingFiles?.items) ? existingFiles.items : [];
  const syncSettings: NovaSyncSettings = {
    ...defaultSyncSettings(),
    ...(existingSync || {}),
    accessMode: 'LIMITED',
    migrationStatus: 'pending_approval',
    syncChatHistoryToFirebase: false,
    syncLocalPreferencesToFirebase: false,
    syncLocalWorkNotesToFirebase: false,
    syncPrivateFilesToFirebase: false,
  };

  if (!existingPrefs) {
    await writeJsonFile(PATHS.localPreferences, localPreferences);
  }
  if (!existingNotes) {
    await writeJsonFile(PATHS.workPrivate, { items: workNotes });
  }
  if (!existingFiles) {
    await writeJsonFile(PATHS.savedFilesIndex, { items: savedFiles });
  }
  if (!existingSync) {
    await writeJsonFile(PATHS.syncSettings, syncSettings);
  }

  let recoveredBrainFromVault: Partial<NovaBrain> | null = null;
  if (existingChats || existingCore) {
    recoveredBrainFromVault = {
      ...(existingCore?.identity ? { identity: existingCore.identity } : {}),
      ...(Array.isArray(existingCore?.memories) ? { memories: existingCore.memories } : {}),
      ...(Array.isArray(existingCore?.projects) ? { projects: existingCore.projects } : {}),
      ...(Array.isArray(existingCore?.tasks) ? { tasks: existingCore.tasks } : {}),
      ...(typeof existingCore?.code === 'string' ? { code: existingCore.code } : {}),
      ...(existingCore?.filename ? { filename: existingCore.filename } : {}),
      ...(existingCore?.language ? { language: existingCore.language } : {}),
      ...(Array.isArray(existingCore?.codeHistory) ? { codeHistory: existingCore.codeHistory } : {}),
      ...(typeof existingCore?.photoRequest === 'string'
        ? { photoRequest: existingCore.photoRequest }
        : {}),
      ...(Array.isArray(existingChats?.chatSessions)
        ? { chatSessions: existingChats.chatSessions }
        : {}),
      ...(Array.isArray(existingChats?.conversations)
        ? { conversations: existingChats.conversations }
        : {}),
      ...(existingChats?.activeChatId ? { activeChatId: existingChats.activeChatId } : {}),
    };
  }

  return {
    driver: getActiveVaultDriver(),
    localPreferences,
    workNotes,
    savedFiles,
    syncSettings,
    recoveredBrainFromVault,
  };
}

function isDefaultOrEmptySecondaryBrain(candidate: NovaBrain): boolean {
  const hasRealSessionTitle = (candidate.chatSessions || []).some(
    (s) => s.title && s.title !== 'Nuova chat'
  );
  return (
    candidate.conversations.length === 0 &&
    candidate.memories.length === 0 &&
    candidate.projects.length === 0 &&
    candidate.tasks.length === 0 &&
    (candidate.codeHistory?.length || 0) === 0 &&
    !candidate.photoRequest.trim() &&
    !hasRealSessionTitle &&
    (candidate.chatSessions?.length || 0) <= 1 &&
    candidate.identity.name === 'NOVA'
  );
}

/**
 * Reconciles primary storage (Directory.Data/NOVA on Android, IndexedDB on Web)
 * with secondary localStorage copy WITHOUT ever relying solely on timestamps
 * and WITHOUT dropping any message, session, memory, project, or task.
 */
export function reconcileBrainSnapshots(
  primaryPartial: Partial<NovaBrain> | null,
  secondary: NovaBrain
): {
  reconciledBrain: NovaBrain;
  mergedFromBoth: boolean;
  summaryText: string;
} {
  if (!primaryPartial) {
    return {
      reconciledBrain: secondary,
      mergedFromBoth: false,
      summaryText: 'Archivio primario inizializzato dalla memoria locale esistente.',
    };
  }

  const primaryHasSessions =
    Array.isArray(primaryPartial.chatSessions) && primaryPartial.chatSessions.length > 0;
  const primaryHasMsgs =
    Array.isArray(primaryPartial.conversations) && primaryPartial.conversations.length > 0;

  // If secondary is a fresh synthetic empty state generated because localStorage was empty/cleared,
  // never inject its random empty session ID into the primary vault.
  if (isDefaultOrEmptySecondaryBrain(secondary) && (primaryHasSessions || primaryHasMsgs)) {
    const merged: NovaBrain = {
      ...secondary,
      ...primaryPartial,
      identity: primaryPartial.identity || secondary.identity,
      memories: Array.isArray(primaryPartial.memories)
        ? primaryPartial.memories
        : secondary.memories,
      projects: Array.isArray(primaryPartial.projects)
        ? primaryPartial.projects
        : secondary.projects,
      tasks: Array.isArray(primaryPartial.tasks) ? primaryPartial.tasks : secondary.tasks,
      chatSessions: primaryPartial.chatSessions || secondary.chatSessions,
      activeChatId: primaryPartial.activeChatId || secondary.activeChatId,
      conversations: primaryPartial.conversations || secondary.conversations,
      code:
        typeof primaryPartial.code === 'string' && primaryPartial.code.length > 0
          ? primaryPartial.code
          : secondary.code,
      filename: primaryPartial.filename || secondary.filename,
      language: primaryPartial.language || secondary.language,
      codeHistory: Array.isArray(primaryPartial.codeHistory)
        ? primaryPartial.codeHistory
        : secondary.codeHistory,
      photoRequest:
        typeof primaryPartial.photoRequest === 'string'
          ? primaryPartial.photoRequest
          : secondary.photoRequest,
      updatedAt: new Date().toISOString(),
    };
    return {
      reconciledBrain: merged,
      mergedFromBoth: false,
      summaryText: 'Dati ripristinati integralmente dalla fonte primaria NOVA/.',
    };
  }

  // Merge Chat Sessions by ID (preserve all sessions from both sources, deduplicate by ID)
  const sessionsMap = new Map<string, NovaChatSession>();
  for (const s of primaryPartial.chatSessions || []) {
    if (s?.id) sessionsMap.set(s.id, s);
  }
  for (const s of secondary.chatSessions || []) {
    if (!s?.id) continue;
    // Do not merge synthetic placeholder 'Nuova chat' if primary already has sessions and this secondary session has no messages
    const hasMsgsInSecondary = secondary.conversations.some((m) => m.chatId === s.id);
    if (s.title === 'Nuova chat' && !hasMsgsInSecondary && sessionsMap.size > 0 && !sessionsMap.has(s.id)) {
      continue;
    }
    const existing = sessionsMap.get(s.id);
    if (!existing) {
      sessionsMap.set(s.id, s);
    } else {
      const existingTs = Date.parse(existing.lastActivityAt) || 0;
      const incomingTs = Date.parse(s.lastActivityAt) || 0;
      sessionsMap.set(s.id, {
        ...existing,
        title:
          existing.title && existing.title !== 'Nuova chat'
            ? existing.title
            : s.title || existing.title,
        startedAt:
          (Date.parse(existing.startedAt) || Infinity) <= (Date.parse(s.startedAt) || Infinity)
            ? existing.startedAt
            : s.startedAt,
        lastActivityAt: existingTs >= incomingTs ? existing.lastActivityAt : s.lastActivityAt,
        pinned: Boolean(existing.pinned || s.pinned),
      });
    }
  }
  const mergedSessions = Array.from(sessionsMap.values()).sort(
    (a, b) => (Date.parse(b.lastActivityAt) || 0) - (Date.parse(a.lastActivityAt) || 0)
  );

  // Merge Messages by ID (fallback signature when missing id), preferring richer record (attachments/previewUrl/memories)
  const msgMap = new Map<string, NovaBrain['conversations'][number]>();
  const msgKey = (m: NovaBrain['conversations'][number], idx: number) =>
    m.id || `${m.chatId || 'nochat'}::${m.role}::${m.date}::${m.text.slice(0, 64)}::${idx}`;

  (primaryPartial.conversations || []).forEach((m, idx) => {
    msgMap.set(msgKey(m, idx), m);
  });
  (secondary.conversations || []).forEach((m, idx) => {
    const key = msgKey(m, idx);
    const existing = msgMap.get(key);
    if (!existing) {
      msgMap.set(key, m);
    } else {
      const mergedAttachments =
        (existing.attachments?.length || 0) >= (m.attachments?.length || 0)
          ? existing.attachments?.map((att, aIdx) => ({
              ...att,
              previewUrl: att.previewUrl || m.attachments?.[aIdx]?.previewUrl,
            }))
          : m.attachments;
      msgMap.set(key, {
        ...existing,
        text: (existing.text || '').length >= (m.text || '').length ? existing.text : m.text,
        attachments: mergedAttachments,
        recalledMemories:
          (existing.recalledMemories?.length || 0) >= (m.recalledMemories?.length || 0)
            ? existing.recalledMemories
            : m.recalledMemories,
        modelUsed: existing.modelUsed || m.modelUsed,
        switchNotice: existing.switchNotice || m.switchNotice,
      });
    }
  });
  const mergedConversations = Array.from(msgMap.values()).sort(
    (a, b) => (Date.parse(a.date) || 0) - (Date.parse(b.date) || 0)
  );

  // Merge Memories by ID, preserving embeddings from either copy
  const memMap = new Map<string, NovaBrain['memories'][number]>();
  for (const m of primaryPartial.memories || []) {
    if (m?.id) memMap.set(m.id, m);
  }
  for (const m of secondary.memories || []) {
    if (!m?.id) continue;
    const existing = memMap.get(m.id);
    if (!existing) {
      memMap.set(m.id, m);
    } else {
      memMap.set(m.id, {
        ...existing,
        embedding:
          Array.isArray(existing.embedding) && existing.embedding.length > 0
            ? existing.embedding
            : m.embedding,
      });
    }
  }
  const mergedMemories = Array.from(memMap.values()).sort(
    (a, b) => (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0)
  );

  // Merge Projects and Tasks without duplicates
  const projMap = new Map<string, NovaBrain['projects'][number]>();
  for (const p of primaryPartial.projects || []) {
    const k = p.id || `${p.name}::${p.date}`;
    projMap.set(k, p);
  }
  for (const p of secondary.projects || []) {
    const k = p.id || `${p.name}::${p.date}`;
    if (!projMap.has(k)) projMap.set(k, p);
  }
  const mergedProjects = Array.from(projMap.values());

  const taskMap = new Map<string, NovaBrain['tasks'][number]>();
  for (const t of primaryPartial.tasks || []) {
    const k = t.id || t.text;
    taskMap.set(k, t);
  }
  for (const t of secondary.tasks || []) {
    const k = t.id || t.text;
    if (!taskMap.has(k)) taskMap.set(k, t);
  }
  const mergedTasks = Array.from(taskMap.values());

  // Merge Code History snapshots
  const snapMap = new Map<string, NonNullable<NovaBrain['codeHistory']>[number]>();
  for (const s of primaryPartial.codeHistory || []) {
    if (s?.id) snapMap.set(s.id, s);
  }
  for (const s of secondary.codeHistory || []) {
    if (s?.id && !snapMap.has(s.id)) snapMap.set(s.id, s);
  }
  const mergedCodeHistory = Array.from(snapMap.values())
    .sort((a, b) => (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0))
    .slice(0, 15);

  const primaryCode = typeof primaryPartial.code === 'string' ? primaryPartial.code : '';
  const finalCode =
    primaryCode.length >= secondary.code.length || primaryCode.trim().length > 0
      ? primaryCode
      : secondary.code;

  const reconciledBrain: NovaBrain = {
    version: 1,
    // Primary vault wins for scalar identity/profile fields when present
    identity: primaryPartial.identity || secondary.identity,
    memories: mergedMemories,
    projects: mergedProjects,
    tasks: mergedTasks,
    chatSessions: mergedSessions.length > 0 ? mergedSessions : secondary.chatSessions,
    activeChatId: primaryPartial.activeChatId || secondary.activeChatId,
    conversations: mergedConversations,
    code: finalCode,
    filename: primaryPartial.filename || secondary.filename,
    language: primaryPartial.language || secondary.language,
    codeHistory: mergedCodeHistory,
    photoRequest:
      typeof primaryPartial.photoRequest === 'string' && primaryPartial.photoRequest.length > 0
        ? primaryPartial.photoRequest
        : secondary.photoRequest,
    updatedAt: new Date().toISOString(),
  };

  const addedFromSecondary = Math.max(
    0,
    mergedConversations.length - (primaryPartial.conversations?.length || 0)
  );
  const summaryText =
    addedFromSecondary > 0
      ? `Riconciliazione completata: fonte primaria NOVA/ preservata e ${addedFromSecondary} messaggi recenti uniti senza duplicati.`
      : 'Fonte primaria NOVA/ verificata e prioritaria rispetto alla copia secondaria.';

  return {
    reconciledBrain,
    mergedFromBoth: addedFromSecondary > 0,
    summaryText,
  };
}

export async function mirrorBrainToPrivateVault(brain: NovaBrain): Promise<number> {
  const localChatPayload = {
    accessMode: VAULT_ACCESS_MODE,
    activeChatId: brain.activeChatId,
    chatSessions: brain.chatSessions || [],
    conversations: brain.conversations || [],
    updatedAt: brain.updatedAt,
  };

  const coreBrainPayload = {
    identity: brain.identity,
    memories: brain.memories,
    projects: brain.projects,
    tasks: brain.tasks,
    code: brain.code,
    filename: brain.filename,
    language: brain.language,
    codeHistory: brain.codeHistory || [],
    photoRequest: brain.photoRequest,
    updatedAt: brain.updatedAt,
  };

  await Promise.all([
    writeJsonFile(PATHS.chatHistory, localChatPayload),
    writeJsonFile(PATHS.coreBrain, coreBrainPayload),
  ]);

  return await computeVaultBytes();
}

export async function computeVaultBytes(): Promise<number> {
  if (!isNativePlatform()) {
    return await idbTotalBytes();
  }

  let total = 0;
  const jsonPaths = [
    PATHS.chatHistory,
    PATHS.localPreferences,
    PATHS.workPrivate,
    PATHS.savedFilesIndex,
    PATHS.coreBrain,
    PATHS.syncSettings,
  ];

  for (const p of jsonPaths) {
    try {
      const stat = await Filesystem.stat({ path: p, directory: Directory.Data });
      total += stat.size || 0;
    } catch {
      // File may not exist yet
    }
  }

  const index = await readJsonFile<{ items: NovaSavedFileEntry[] }>(PATHS.savedFilesIndex);
  for (const item of index?.items || []) {
    total += item.size || 0;
  }
  return total;
}

export async function persistLocalPreferences(
  prefs: NovaLocalPreferences
): Promise<NovaLocalPreferences> {
  const next: NovaLocalPreferences = {
    ...prefs,
    updatedAt: new Date().toISOString(),
  };
  await writeJsonFile(PATHS.localPreferences, next);
  return next;
}

export async function persistWorkNotes(notes: NovaLocalWorkNote[]): Promise<void> {
  await writeJsonFile(PATHS.workPrivate, { items: notes });
}

export async function saveUserFileToPrivateVault(params: {
  name: string;
  mimeType: string;
  data: string;
  encoding: 'utf8' | 'base64';
  source: NovaSavedFileEntry['source'];
}): Promise<NovaSavedFileEntry[]> {
  const safeName = sanitizeFilename(params.name);
  const id = `file_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`;
  const relativePath = resolvePrivateNovaPath(`NOVA/files/${id}_${safeName}`);
  const now = new Date().toISOString();
  const size = params.encoding === 'utf8' ? utf8Size(params.data) : base64ByteSize(params.data);

  await writePrivateFile(relativePath, params.data, params.encoding);

  const existing = (await readJsonFile<{ items: NovaSavedFileEntry[] }>(PATHS.savedFilesIndex))?.items || [];
  const nextEntry: NovaSavedFileEntry = {
    id,
    name: safeName,
    relativePath,
    mimeType: params.mimeType || 'application/octet-stream',
    size,
    encoding: params.encoding,
    source: params.source,
    createdAt: now,
    updatedAt: now,
  };

  const nextList = [nextEntry, ...existing];
  await writeJsonFile(PATHS.savedFilesIndex, { items: nextList });
  return nextList;
}

export async function readUserFileFromPrivateVault(
  entry: NovaSavedFileEntry
): Promise<string | null> {
  return await readPrivateFile(entry.relativePath, entry.encoding);
}

export async function deleteUserFileFromPrivateVault(id: string): Promise<NovaSavedFileEntry[]> {
  const existing = (await readJsonFile<{ items: NovaSavedFileEntry[] }>(PATHS.savedFilesIndex))?.items || [];
  const target = existing.find((f) => f.id === id);
  if (target) {
    await deletePrivateFileRaw(target.relativePath);
  }
  const next = existing.filter((f) => f.id !== id);
  await writeJsonFile(PATHS.savedFilesIndex, { items: next });
  return next;
}

export async function exportSinglePrivateFile(entry: NovaSavedFileEntry): Promise<boolean> {
  const data = await readUserFileFromPrivateVault(entry);
  if (data === null) return false;

  let blob: Blob;
  if (entry.encoding === 'utf8') {
    blob = new Blob([data], { type: entry.mimeType || 'text/plain;charset=utf-8' });
  } else {
    const binary = atob(data);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    blob = new Blob([bytes], { type: entry.mimeType || 'application/octet-stream' });
  }
  await saveBlobFile(blob, entry.name);
  return true;
}

export function summarizeBackupPackage(
  pkg: NovaVaultExportPackage
): NovaBackupVerificationSummary {
  const conversations = Array.isArray(pkg.localUserData?.conversations)
    ? pkg.localUserData.conversations
    : [];
  const attachmentRefsCount = conversations.reduce(
    (sum, msg) => sum + (Array.isArray(msg.attachments) ? msg.attachments.length : 0),
    0
  );

  return {
    exportedAt: pkg.exportedAt || new Date().toISOString(),
    chatSessionsCount: Array.isArray(pkg.localUserData?.chatSessions)
      ? pkg.localUserData.chatSessions.length
      : 0,
    messagesCount: conversations.length,
    attachmentRefsCount,
    workNotesCount: Array.isArray(pkg.localUserData?.workNotes)
      ? pkg.localUserData.workNotes.length
      : 0,
    savedFilesCount: Array.isArray(pkg.localUserData?.savedFiles)
      ? pkg.localUserData.savedFiles.length
      : 0,
    memoriesCount: Array.isArray(pkg.coreBrainKnowledge?.memories)
      ? pkg.coreBrainKnowledge.memories.length
      : 0,
    projectsCount: Array.isArray(pkg.coreBrainKnowledge?.projects)
      ? pkg.coreBrainKnowledge.projects.length
      : 0,
    tasksCount: Array.isArray(pkg.coreBrainKnowledge?.tasks)
      ? pkg.coreBrainKnowledge.tasks.length
      : 0,
    codeLength:
      typeof pkg.coreBrainKnowledge?.code === 'string' ? pkg.coreBrainKnowledge.code.length : 0,
    hasIdentity: Boolean(
      pkg.coreBrainKnowledge?.identity &&
        typeof pkg.coreBrainKnowledge.identity.name === 'string' &&
        pkg.coreBrainKnowledge.identity.name.trim().length > 0
    ),
    hasLocalPreferences: Boolean(
      pkg.localUserData?.localPreferences &&
        typeof pkg.localUserData.localPreferences === 'object'
    ),
  };
}

export async function createVerifiedPreMigrationBackupPackage(params: {
  brain: NovaBrain;
  localPreferences: NovaLocalPreferences;
  workNotes: NovaLocalWorkNote[];
  savedFiles: NovaSavedFileEntry[];
  syncSettings: NovaSyncSettings;
}): Promise<{
  pkg: NovaVaultExportPackage;
  jsonText: string;
  nextSyncSettings: NovaSyncSettings;
  summary: NovaBackupVerificationSummary;
}> {
  // Always reconcile against disk/IDB files if present so nothing persisted in NOVA/ is missed
  const diskPrefs = await readJsonFile<NovaLocalPreferences>(PATHS.localPreferences);
  const diskNotes = (await readJsonFile<{ items: NovaLocalWorkNote[] }>(PATHS.workPrivate))?.items;
  const diskFiles = (await readJsonFile<{ items: NovaSavedFileEntry[] }>(PATHS.savedFilesIndex))
    ?.items;

  const effectivePreferences: NovaLocalPreferences = {
    ...defaultLocalPreferences(),
    ...(diskPrefs || {}),
    ...(params.localPreferences || {}),
  };

  const workNotesMap = new Map<string, NovaLocalWorkNote>();
  for (const n of diskNotes || []) {
    if (n?.id) workNotesMap.set(n.id, n);
  }
  for (const n of params.workNotes || []) {
    if (n?.id) workNotesMap.set(n.id, n);
  }
  const effectiveWorkNotes = Array.from(workNotesMap.values());

  const savedFileMetaMap = new Map<string, NovaSavedFileEntry>();
  for (const f of diskFiles || []) {
    if (f?.id) savedFileMetaMap.set(f.id, f);
  }
  for (const f of params.savedFiles || []) {
    if (f?.id) savedFileMetaMap.set(f.id, f);
  }

  const filesWithData: Array<NovaSavedFileEntry & { data: string }> = [];
  for (const entry of savedFileMetaMap.values()) {
    const content = await readUserFileFromPrivateVault(entry);
    if (content === null) {
      throw new Error(
        `Impossibile leggere il file privato "${entry.name}" durante la verifica del backup.`
      );
    }
    filesWithData.push({ ...entry, data: content });
  }

  const now = new Date().toISOString();
  const nextSyncSettings: NovaSyncSettings = {
    ...params.syncSettings,
    accessMode: 'LIMITED',
    // Keep pending_approval until full verification and explicit user confirmation
    migrationStatus: 'pending_approval',
    syncLocalPreferencesToFirebase: false,
    syncLocalWorkNotesToFirebase: false,
    syncPrivateFilesToFirebase: false,
    lastPreMigrationBackupAt: now,
    updatedAt: now,
  };

  const pkg: NovaVaultExportPackage = {
    packageType: 'NOVA_PRIVATE_VAULT_BACKUP',
    packageVersion: 2,
    exportedAt: now,
    accessMode: 'LIMITED',
    localUserData: {
      chatSessions: Array.isArray(params.brain.chatSessions) ? params.brain.chatSessions : [],
      conversations: Array.isArray(params.brain.conversations) ? params.brain.conversations : [],
      activeChatId: params.brain.activeChatId,
      localPreferences: effectivePreferences,
      workNotes: effectiveWorkNotes,
      savedFiles: filesWithData,
    },
    coreBrainKnowledge: {
      identity: params.brain.identity,
      memories: Array.isArray(params.brain.memories) ? params.brain.memories : [],
      projects: Array.isArray(params.brain.projects) ? params.brain.projects : [],
      tasks: Array.isArray(params.brain.tasks) ? params.brain.tasks : [],
      code: typeof params.brain.code === 'string' ? params.brain.code : '',
      filename: params.brain.filename || 'mio_progetto.html',
      language: params.brain.language || 'HTML',
      codeHistory: Array.isArray(params.brain.codeHistory) ? params.brain.codeHistory : [],
      photoRequest: typeof params.brain.photoRequest === 'string' ? params.brain.photoRequest : '',
    },
    syncSettings: nextSyncSettings,
  };

  const jsonText = JSON.stringify(pkg, null, 2);
  const selfCheck = validatePreMigrationBackupText(jsonText);
  if (!selfCheck.ok || !selfCheck.summary) {
    throw new Error(selfCheck.error || 'Verifica integrità del backup generato non superata.');
  }

  return {
    pkg,
    jsonText,
    nextSyncSettings,
    summary: selfCheck.summary,
  };
}

export async function buildAndExportPreMigrationBackup(params: {
  brain: NovaBrain;
  localPreferences: NovaLocalPreferences;
  workNotes: NovaLocalWorkNote[];
  savedFiles: NovaSavedFileEntry[];
  syncSettings: NovaSyncSettings;
}): Promise<{ syncSettings: NovaSyncSettings; summary: NovaBackupVerificationSummary }> {
  const { jsonText, nextSyncSettings, summary } =
    await createVerifiedPreMigrationBackupPackage(params);

  await writeJsonFile(PATHS.syncSettings, nextSyncSettings);

  const stamp = summary.exportedAt.slice(0, 10);
  const blob = new Blob([jsonText], { type: 'application/json' });
  await saveBlobFile(blob, `NOVA_BACKUP_COMPLETO_${stamp}.json`);
  return { syncSettings: nextSyncSettings, summary };
}

export function validatePreMigrationBackupText(rawText: string): {
  ok: boolean;
  pkg?: NovaVaultExportPackage;
  summary?: NovaBackupVerificationSummary;
  error?: string;
} {
  try {
    const parsed = JSON.parse(rawText);
    if (
      !parsed ||
      typeof parsed !== 'object' ||
      parsed.packageType !== 'NOVA_PRIVATE_VAULT_BACKUP' ||
      parsed.packageVersion !== 2
    ) {
      return {
        ok: false,
        error: 'Il file non è un backup completo NOVA_PRIVATE_VAULT_BACKUP v2.',
      };
    }

    const localData = parsed.localUserData;
    const core = parsed.coreBrainKnowledge;
    if (!localData || typeof localData !== 'object' || !core || typeof core !== 'object') {
      return {
        ok: false,
        error: 'Struttura backup incompleta: mancano le sezioni localUserData o coreBrainKnowledge.',
      };
    }

    if (
      !Array.isArray(localData.chatSessions) ||
      !Array.isArray(localData.conversations) ||
      !Array.isArray(localData.workNotes) ||
      !Array.isArray(localData.savedFiles) ||
      !localData.localPreferences ||
      typeof localData.localPreferences !== 'object'
    ) {
      return {
        ok: false,
        error:
          'Sezione dati locali non valida o incompleta (chatSessions, conversations, preferenze, workNotes o savedFiles mancanti).',
      };
    }

    if (
      !core.identity ||
      typeof core.identity !== 'object' ||
      typeof core.identity.name !== 'string' ||
      !Array.isArray(core.memories) ||
      !Array.isArray(core.projects) ||
      !Array.isArray(core.tasks) ||
      typeof core.code !== 'string'
    ) {
      return {
        ok: false,
        error:
          'Sezione cervello NOVA non valida o incompleta (identity, memories, projects, tasks o code mancanti).',
      };
    }

    for (const fileEntry of localData.savedFiles) {
      if (
        !fileEntry ||
        typeof fileEntry.id !== 'string' ||
        typeof fileEntry.name !== 'string' ||
        typeof fileEntry.data !== 'string'
      ) {
        return {
          ok: false,
          error: 'Uno dei file privati nel backup è danneggiato o privo di contenuto.',
        };
      }
    }

    const pkg = parsed as NovaVaultExportPackage;
    return {
      ok: true,
      pkg,
      summary: summarizeBackupPackage(pkg),
    };
  } catch {
    return { ok: false, error: 'File JSON di backup non valido o danneggiato.' };
  }
}

export async function restorePreMigrationBackupPackage(pkg: NovaVaultExportPackage): Promise<{
  restoredBrain: NovaBrain;
  localPreferences: NovaLocalPreferences;
  workNotes: NovaLocalWorkNote[];
  savedFiles: NovaSavedFileEntry[];
  syncSettings: NovaSyncSettings;
  summary: NovaBackupVerificationSummary;
}> {
  const validation = validatePreMigrationBackupText(JSON.stringify(pkg));
  if (!validation.ok || !validation.pkg || !validation.summary) {
    throw new Error(validation.error || 'Impossibile ripristinare: backup non valido.');
  }

  await ensureNativeFolders();

  const existingFiles =
    (await readJsonFile<{ items: NovaSavedFileEntry[] }>(PATHS.savedFilesIndex))?.items || [];

  // Write restored files FIRST so nothing is deleted before new files succeed
  const restoredSavedFiles: NovaSavedFileEntry[] = [];
  const writtenPaths = new Set<string>();
  for (const item of pkg.localUserData.savedFiles || []) {
    const safeName = sanitizeFilename(item.name);
    const relativePath = resolvePrivateNovaPath(`NOVA/files/${item.id}_${safeName}`);
    await writePrivateFile(
      relativePath,
      item.data || '',
      item.encoding === 'base64' ? 'base64' : 'utf8'
    );
    writtenPaths.add(relativePath);
    restoredSavedFiles.push({
      id: item.id,
      name: safeName,
      relativePath,
      mimeType: item.mimeType || 'application/octet-stream',
      size: item.size || 0,
      encoding: item.encoding === 'base64' ? 'base64' : 'utf8',
      source: item.source || 'manual',
      createdAt: item.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
  }

  // Only remove old orphaned NOVA/files/ entries after all restored files succeeded
  for (const oldFile of existingFiles) {
    if (!writtenPaths.has(oldFile.relativePath)) {
      await deletePrivateFileRaw(oldFile.relativePath);
    }
  }

  const localPreferences: NovaLocalPreferences = {
    ...defaultLocalPreferences(),
    ...(pkg.localUserData.localPreferences || {}),
    updatedAt: new Date().toISOString(),
  };

  const workNotes: NovaLocalWorkNote[] = Array.isArray(pkg.localUserData.workNotes)
    ? pkg.localUserData.workNotes.map((n) => ({ ...n, cloudSynced: false }))
    : [];

  const syncSettings: NovaSyncSettings = {
    ...defaultSyncSettings(),
    ...(pkg.syncSettings || {}),
    accessMode: 'LIMITED',
    // Keep pending_approval until full verification and explicit user approval
    migrationStatus: 'pending_approval',
    syncLocalPreferencesToFirebase: false,
    syncLocalWorkNotesToFirebase: false,
    syncPrivateFilesToFirebase: false,
    updatedAt: new Date().toISOString(),
  };

  await Promise.all([
    writeJsonFile(PATHS.localPreferences, localPreferences),
    writeJsonFile(PATHS.workPrivate, { items: workNotes }),
    writeJsonFile(PATHS.savedFilesIndex, { items: restoredSavedFiles }),
    writeJsonFile(PATHS.syncSettings, syncSettings),
  ]);

  const now = new Date().toISOString();
  const restoredBrain: NovaBrain = {
    version: 1,
    identity: pkg.coreBrainKnowledge.identity,
    memories: Array.isArray(pkg.coreBrainKnowledge.memories) ? pkg.coreBrainKnowledge.memories : [],
    projects: Array.isArray(pkg.coreBrainKnowledge.projects) ? pkg.coreBrainKnowledge.projects : [],
    tasks: Array.isArray(pkg.coreBrainKnowledge.tasks) ? pkg.coreBrainKnowledge.tasks : [],
    code: pkg.coreBrainKnowledge.code || '',
    filename: pkg.coreBrainKnowledge.filename || 'mio_progetto.html',
    language: pkg.coreBrainKnowledge.language || 'HTML',
    codeHistory: Array.isArray(pkg.coreBrainKnowledge.codeHistory)
      ? pkg.coreBrainKnowledge.codeHistory
      : [],
    photoRequest: pkg.coreBrainKnowledge.photoRequest || '',
    chatSessions: Array.isArray(pkg.localUserData.chatSessions)
      ? pkg.localUserData.chatSessions
      : [],
    activeChatId: pkg.localUserData.activeChatId,
    conversations: Array.isArray(pkg.localUserData.conversations)
      ? pkg.localUserData.conversations
      : [],
    updatedAt: now,
  };

  await mirrorBrainToPrivateVault(restoredBrain);

  return {
    restoredBrain,
    localPreferences,
    workNotes,
    savedFiles: restoredSavedFiles,
    syncSettings,
    summary: validation.summary,
  };
}
