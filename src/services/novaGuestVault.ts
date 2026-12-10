import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { isNativePlatform } from '../utils/platform';
import type {
  NovaBrain,
  NovaChatSession,
  NovaGuestAttachmentEntry,
  NovaGuestVaultStatus,
  NovaIdentity,
  NovaLocalPreferences,
  NovaMemory,
  NovaMessage,
  NovaProject,
  NovaTask,
} from '../types/nova';

/**
 * Isolated local storage engine exclusively for NOVA Guest Mode (`UTENTE OSPITE`).
 *
 * Isolation guarantees:
 * - Strictly confined inside `NOVA/GUEST/...` (Android `Directory.Data`) and a dedicated
 *   IndexedDB database `NOVA_GUEST_VAULT_DB` (Web/PWA).
 * - Never touches `NOVA_CORE_V1`, `NOVA_PRIVATE_VAULT_DB`, Firebase Firestore, or Google Drive.
 * - Never falls back to `localStorage` as primary storage; surfaces clear errors if storage fails.
 */

export const GUEST_ROOT_PREFIX = 'NOVA/GUEST' as const;
const GUEST_IDB_NAME = 'NOVA_GUEST_VAULT_DB';
const GUEST_IDB_STORE = 'nova_guest_files';
const GUEST_IDB_VERSION = 1;

export const GUEST_PATHS = {
  profileDir: 'NOVA/GUEST/PROFILE',
  memoryDir: 'NOVA/GUEST/MEMORY',
  conversationsDir: 'NOVA/GUEST/CONVERSATIONS',
  projectsDir: 'NOVA/GUEST/PROJECTS',
  settingsDir: 'NOVA/GUEST/SETTINGS',
  attachmentsDir: 'NOVA/GUEST/ATTACHMENTS',

  profileFile: 'NOVA/GUEST/PROFILE/profile.json',
  memoriesFile: 'NOVA/GUEST/MEMORY/memories.json',
  universalMemoryFile: 'NOVA/GUEST/MEMORY/universal_index_v1.json',
  conversationsFile: 'NOVA/GUEST/CONVERSATIONS/chats.json',
  projectsTasksFile: 'NOVA/GUEST/PROJECTS/projects_tasks.json',
  settingsFile: 'NOVA/GUEST/SETTINGS/settings.json',
  attachmentsIndexFile: 'NOVA/GUEST/ATTACHMENTS/index.json',
} as const;

export const DEFAULT_GUEST_PREFERENCES: NovaLocalPreferences = {
  preferredModel: 'auto',
  autoSpeak: false,
  autoSwitchOn503: true,
  dictationLanguage: 'it-IT',
  updatedAt: new Date().toISOString(),
};

export function createDefaultGuestIdentity(): NovaIdentity {
  return {
    name: 'NOVA',
    personality:
      'Assistente personale intelligente, collaborativa e chiara in italiano (Modalità Ospite locale).',
    voiceName: 'Zephyr',
  };
}

export function createEmptyGuestBrain(): NovaBrain {
  return {
    version: 1,
    identity: createDefaultGuestIdentity(),
    memories: [],
    conversations: [],
    chatSessions: [],
    activeChatId: undefined,
    projects: [],
    tasks: [],
    code: '',
    filename: 'app_nova.html',
    language: 'HTML',
    codeHistory: [],
    photoRequest: '',
    updatedAt: new Date().toISOString(),
  };
}

interface GuestStoredRecord {
  path: string;
  data: string;
  encoding: 'utf8' | 'base64';
  size: number;
  updatedAt: string;
}

interface GuestProfileFile {
  displayName: string;
  identity: NovaIdentity;
  updatedAt: string;
}

interface GuestMemoriesFile {
  memories: NovaMemory[];
  updatedAt: string;
}

interface GuestConversationsFile {
  chatSessions: NovaChatSession[];
  conversations: NovaMessage[];
  activeChatId?: string;
  updatedAt: string;
}

interface GuestProjectsTasksFile {
  projects: NovaProject[];
  tasks: NovaTask[];
  photoRequest: string;
  updatedAt: string;
}

interface GuestAttachmentsIndexFile {
  attachments: NovaGuestAttachmentEntry[];
  updatedAt: string;
}

export interface GuestHydratedVaultData {
  brain: NovaBrain;
  preferences: NovaLocalPreferences;
  attachments: NovaGuestAttachmentEntry[];
  status: NovaGuestVaultStatus;
}

function utf8ByteSize(text: string): number {
  return new TextEncoder().encode(text).length;
}

export function resolveGuestScopedPath(rawPath: string): string {
  const cleaned = rawPath
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .trim();

  if (!cleaned || cleaned.includes('\0')) {
    throw new Error('Percorso archivio ospite non valido.');
  }

  const parts = cleaned.split('/').filter(Boolean);
  if (parts.some((seg) => seg === '.' || seg === '..')) {
    throw new Error('Accesso consentito esclusivamente dentro NOVA/GUEST/.');
  }

  const normalized = parts.join('/');
  if (normalized !== GUEST_ROOT_PREFIX && !normalized.startsWith(`${GUEST_ROOT_PREFIX}/`)) {
    throw new Error('Operazione esterna alla cartella NOVA/GUEST/ bloccata.');
  }
  return normalized;
}

export function sanitizeGuestAttachmentFilename(rawName: string): string {
  const base = rawName
    .split(/[/\\]/)
    .pop()
    ?.replace(/[^a-zA-Z0-9._-]/g, '_')
    .replace(/^_+/, '')
    .slice(0, 72);
  return base && base.length > 0 ? base : 'allegato_ospite.dat';
}

function openGuestIdb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('Archivio locale IndexedDB non disponibile su questo browser o WebView.'));
      return;
    }
    const req = indexedDB.open(GUEST_IDB_NAME, GUEST_IDB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(GUEST_IDB_STORE)) {
        db.createObjectStore(GUEST_IDB_STORE, { keyPath: 'path' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () =>
      reject(req.error || new Error('Impossibile aprire il database locale ospite IndexedDB.'));
  });
}

async function guestIdbGet(path: string): Promise<GuestStoredRecord | null> {
  const db = await openGuestIdb();
  return new Promise<GuestStoredRecord | null>((resolve, reject) => {
    const tx = db.transaction(GUEST_IDB_STORE, 'readonly');
    const store = tx.objectStore(GUEST_IDB_STORE);
    const req = store.get(path);
    req.onsuccess = () => resolve((req.result as GuestStoredRecord) || null);
    req.onerror = () =>
      reject(req.error || new Error(`Errore lettura file ospite (${path}) da IndexedDB.`));
  });
}

async function guestIdbPut(record: GuestStoredRecord): Promise<void> {
  const db = await openGuestIdb();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(GUEST_IDB_STORE, 'readwrite');
    const store = tx.objectStore(GUEST_IDB_STORE);
    const req = store.put(record);
    req.onsuccess = () => resolve();
    req.onerror = () =>
      reject(req.error || new Error(`Errore salvataggio file ospite (${record.path}) in IndexedDB.`));
  });
}

async function guestIdbDelete(path: string): Promise<void> {
  const db = await openGuestIdb();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(GUEST_IDB_STORE, 'readwrite');
    const store = tx.objectStore(GUEST_IDB_STORE);
    const req = store.delete(path);
    req.onsuccess = () => resolve();
    req.onerror = () =>
      reject(req.error || new Error(`Errore eliminazione file ospite (${path}) da IndexedDB.`));
  });
}

async function guestIdbGetAll(): Promise<GuestStoredRecord[]> {
  const db = await openGuestIdb();
  return new Promise<GuestStoredRecord[]>((resolve, reject) => {
    const tx = db.transaction(GUEST_IDB_STORE, 'readonly');
    const store = tx.objectStore(GUEST_IDB_STORE);
    const req = store.getAll();
    req.onsuccess = () => resolve((req.result as GuestStoredRecord[]) || []);
    req.onerror = () =>
      reject(req.error || new Error('Errore scansione archivio ospite IndexedDB.'));
  });
}

async function guestIdbClearAll(): Promise<void> {
  const db = await openGuestIdb();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(GUEST_IDB_STORE, 'readwrite');
    const store = tx.objectStore(GUEST_IDB_STORE);
    const req = store.clear();
    req.onsuccess = () => resolve();
    req.onerror = () =>
      reject(req.error || new Error('Impossibile svuotare archivio ospite IndexedDB.'));
  });
}

export async function ensureGuestDir(rawDir: string): Promise<void> {
  const safeDir = resolveGuestScopedPath(rawDir);
  if (!isNativePlatform()) return;
  try {
    await Filesystem.mkdir({
      path: safeDir,
      directory: Directory.Data,
      recursive: true,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (!/exist/i.test(msg)) {
      throw new Error(`Impossibile creare la cartella locale ${safeDir}: ${msg}`);
    }
  }
}

export async function ensureAllGuestDirectories(): Promise<void> {
  if (!isNativePlatform()) return;
  await ensureGuestDir(GUEST_ROOT_PREFIX);
  await ensureGuestDir(GUEST_PATHS.profileDir);
  await ensureGuestDir(GUEST_PATHS.memoryDir);
  await ensureGuestDir(GUEST_PATHS.conversationsDir);
  await ensureGuestDir(GUEST_PATHS.projectsDir);
  await ensureGuestDir(GUEST_PATHS.settingsDir);
  await ensureGuestDir(GUEST_PATHS.attachmentsDir);
}

export async function writeGuestJson(rawPath: string, payload: unknown): Promise<number> {
  const safePath = resolveGuestScopedPath(rawPath);
  const serialized = JSON.stringify(payload, null, 2);
  const size = utf8ByteSize(serialized);

  if (isNativePlatform()) {
    const parent = safePath.split('/').slice(0, -1).join('/');
    if (parent) await ensureGuestDir(parent);
    await Filesystem.writeFile({
      path: safePath,
      data: serialized,
      directory: Directory.Data,
      recursive: true,
      encoding: Encoding.UTF8,
    });
    return size;
  }

  await guestIdbPut({
    path: safePath,
    data: serialized,
    encoding: 'utf8',
    size,
    updatedAt: new Date().toISOString(),
  });
  return size;
}

export async function readGuestJson<T>(rawPath: string): Promise<T | null> {
  const safePath = resolveGuestScopedPath(rawPath);

  if (isNativePlatform()) {
    try {
      const res = await Filesystem.readFile({
        path: safePath,
        directory: Directory.Data,
        encoding: Encoding.UTF8,
      });
      const raw = typeof res.data === 'string' ? res.data : await res.data.text();
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  }

  const record = await guestIdbGet(safePath);
  if (!record?.data) return null;
  try {
    return JSON.parse(record.data) as T;
  } catch {
    return null;
  }
}

async function writeGuestBinaryOrTextFile(
  rawPath: string,
  data: string,
  encoding: 'utf8' | 'base64'
): Promise<number> {
  const safePath = resolveGuestScopedPath(rawPath);
  const size =
    encoding === 'base64' ? Math.floor((data.length * 3) / 4) : utf8ByteSize(data);

  if (isNativePlatform()) {
    await ensureGuestDir(GUEST_PATHS.attachmentsDir);
    await Filesystem.writeFile({
      path: safePath,
      data,
      directory: Directory.Data,
      recursive: true,
      ...(encoding === 'utf8' ? { encoding: Encoding.UTF8 } : {}),
    });
    return size;
  }

  await guestIdbPut({
    path: safePath,
    data,
    encoding,
    size,
    updatedAt: new Date().toISOString(),
  });
  return size;
}

async function readGuestFileRaw(
  rawPath: string,
  encoding: 'utf8' | 'base64'
): Promise<string | null> {
  const safePath = resolveGuestScopedPath(rawPath);

  if (isNativePlatform()) {
    try {
      const res = await Filesystem.readFile({
        path: safePath,
        directory: Directory.Data,
        ...(encoding === 'utf8' ? { encoding: Encoding.UTF8 } : {}),
      });
      if (typeof res.data === 'string') return res.data;
      const buf = await res.data.arrayBuffer();
      let binary = '';
      const bytes = new Uint8Array(buf);
      for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
      return btoa(binary);
    } catch {
      return null;
    }
  }

  const rec = await guestIdbGet(safePath);
  return rec?.data ?? null;
}

async function deleteGuestFile(rawPath: string): Promise<void> {
  const safePath = resolveGuestScopedPath(rawPath);

  if (isNativePlatform()) {
    try {
      await Filesystem.deleteFile({
        path: safePath,
        directory: Directory.Data,
      });
    } catch {
      // Ignore missing file
    }
    return;
  }

  await guestIdbDelete(safePath);
}

export async function calculateGuestVaultTotalBytes(): Promise<number> {
  if (isNativePlatform()) {
    const dirs = [
      GUEST_PATHS.profileDir,
      GUEST_PATHS.memoryDir,
      GUEST_PATHS.conversationsDir,
      GUEST_PATHS.projectsDir,
      GUEST_PATHS.settingsDir,
      GUEST_PATHS.attachmentsDir,
    ];
    let total = 0;
    for (const dir of dirs) {
      try {
        const res = await Filesystem.readdir({
          path: dir,
          directory: Directory.Data,
        });
        for (const entry of res.files || []) {
          if (entry.type === 'file') {
            total += Number(entry.size || 0);
          }
        }
      } catch {
        // Ignore missing subdir
      }
    }
    return total;
  }

  const all = await guestIdbGetAll();
  return all
    .filter((r) => r.path.startsWith(`${GUEST_ROOT_PREFIX}/`))
    .reduce((acc, r) => acc + (r.size || 0), 0);
}

export async function initializeGuestVault(): Promise<GuestHydratedVaultData> {
  const driver: GuestHydratedVaultData['status']['driver'] = isNativePlatform()
    ? 'android_private_data'
    : 'web_indexeddb';

  await ensureAllGuestDirectories();

  const now = new Date().toISOString();
  const baseBrain = createEmptyGuestBrain();

  const [
    profileDoc,
    memoriesDoc,
    conversationsDoc,
    projectsDoc,
    settingsDoc,
    attachmentsDoc,
  ] = await Promise.all([
    readGuestJson<GuestProfileFile>(GUEST_PATHS.profileFile),
    readGuestJson<GuestMemoriesFile>(GUEST_PATHS.memoriesFile),
    readGuestJson<GuestConversationsFile>(GUEST_PATHS.conversationsFile),
    readGuestJson<GuestProjectsTasksFile>(GUEST_PATHS.projectsTasksFile),
    readGuestJson<NovaLocalPreferences>(GUEST_PATHS.settingsFile),
    readGuestJson<GuestAttachmentsIndexFile>(GUEST_PATHS.attachmentsIndexFile),
  ]);

  if (!profileDoc) {
    await writeGuestJson(GUEST_PATHS.profileFile, {
      displayName: 'Utente Ospite',
      identity: baseBrain.identity,
      updatedAt: now,
    } satisfies GuestProfileFile);
  }
  if (!memoriesDoc) {
    await writeGuestJson(GUEST_PATHS.memoriesFile, {
      memories: [],
      updatedAt: now,
    } satisfies GuestMemoriesFile);
  }
  if (!conversationsDoc) {
    await writeGuestJson(GUEST_PATHS.conversationsFile, {
      chatSessions: [],
      conversations: [],
      activeChatId: undefined,
      updatedAt: now,
    } satisfies GuestConversationsFile);
  }
  if (!projectsDoc) {
    await writeGuestJson(GUEST_PATHS.projectsTasksFile, {
      projects: [],
      tasks: [],
      photoRequest: '',
      updatedAt: now,
    } satisfies GuestProjectsTasksFile);
  }
  if (!settingsDoc) {
    await writeGuestJson(GUEST_PATHS.settingsFile, {
      ...DEFAULT_GUEST_PREFERENCES,
      updatedAt: now,
    });
  }
  if (!attachmentsDoc) {
    await writeGuestJson(GUEST_PATHS.attachmentsIndexFile, {
      attachments: [],
      updatedAt: now,
    } satisfies GuestAttachmentsIndexFile);
  }

  const hydratedBrain: NovaBrain = {
    ...baseBrain,
    identity: profileDoc?.identity || baseBrain.identity,
    memories: Array.isArray(memoriesDoc?.memories) ? memoriesDoc.memories : [],
    chatSessions: Array.isArray(conversationsDoc?.chatSessions)
      ? conversationsDoc.chatSessions
      : [],
    conversations: Array.isArray(conversationsDoc?.conversations)
      ? conversationsDoc.conversations
      : [],
    activeChatId: conversationsDoc?.activeChatId,
    projects: Array.isArray(projectsDoc?.projects) ? projectsDoc.projects : [],
    tasks: Array.isArray(projectsDoc?.tasks) ? projectsDoc.tasks : [],
    photoRequest: typeof projectsDoc?.photoRequest === 'string' ? projectsDoc.photoRequest : '',
  };

  const hydratedPrefs: NovaLocalPreferences = settingsDoc
    ? {
        preferredModel: settingsDoc.preferredModel || 'auto',
        autoSpeak: Boolean(settingsDoc.autoSpeak),
        autoSwitchOn503: settingsDoc.autoSwitchOn503 !== false,
        dictationLanguage: settingsDoc.dictationLanguage || 'it-IT',
        updatedAt: settingsDoc.updatedAt || now,
      }
    : { ...DEFAULT_GUEST_PREFERENCES, updatedAt: now };

  const hydratedAttachments = Array.isArray(attachmentsDoc?.attachments)
    ? attachmentsDoc.attachments
    : [];

  const totalBytes = await calculateGuestVaultTotalBytes();

  return {
    brain: hydratedBrain,
    preferences: hydratedPrefs,
    attachments: hydratedAttachments,
    status: {
      initialized: true,
      driver,
      rootFolderName: GUEST_ROOT_PREFIX,
      totalBytes,
      lastSavedAt: now,
      lastError: null,
    },
  };
}

export async function saveGuestBrainSnapshot(brain: NovaBrain): Promise<{
  savedAt: string;
  totalBytes: number;
}> {
  const now = new Date().toISOString();
  await Promise.all([
    writeGuestJson(GUEST_PATHS.profileFile, {
      displayName: 'Utente Ospite',
      identity: brain.identity,
      updatedAt: now,
    } satisfies GuestProfileFile),
    writeGuestJson(GUEST_PATHS.memoriesFile, {
      memories: brain.memories,
      updatedAt: now,
    } satisfies GuestMemoriesFile),
    writeGuestJson(GUEST_PATHS.conversationsFile, {
      chatSessions: brain.chatSessions ?? [],
      conversations: brain.conversations,
      activeChatId: brain.activeChatId,
      updatedAt: now,
    } satisfies GuestConversationsFile),
    writeGuestJson(GUEST_PATHS.projectsTasksFile, {
      projects: brain.projects,
      tasks: brain.tasks,
      photoRequest: brain.photoRequest,
      updatedAt: now,
    } satisfies GuestProjectsTasksFile),
  ]);
  const totalBytes = await calculateGuestVaultTotalBytes();
  return { savedAt: now, totalBytes };
}

export async function saveGuestSettingsSnapshot(
  prefs: NovaLocalPreferences
): Promise<NovaLocalPreferences> {
  const next: NovaLocalPreferences = {
    ...prefs,
    updatedAt: new Date().toISOString(),
  };
  await writeGuestJson(GUEST_PATHS.settingsFile, next);
  return next;
}

export async function saveGuestAttachment(input: {
  name: string;
  data: string;
  encoding: 'utf8' | 'base64';
  mimeType: string;
  source: 'photo_lab' | 'chat' | 'manual';
}): Promise<NovaGuestAttachmentEntry[]> {
  const now = new Date().toISOString();
  const id = `gst_att_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const safeName = sanitizeGuestAttachmentFilename(input.name);
  const relativePath = resolveGuestScopedPath(
    `${GUEST_PATHS.attachmentsDir}/${id}_${safeName}`
  );

  const size = await writeGuestBinaryOrTextFile(relativePath, input.data, input.encoding);
  const current =
    (await readGuestJson<GuestAttachmentsIndexFile>(GUEST_PATHS.attachmentsIndexFile))
      ?.attachments || [];

  const entry: NovaGuestAttachmentEntry = {
    id,
    name: safeName,
    relativePath,
    mimeType: input.mimeType || 'application/octet-stream',
    size,
    encoding: input.encoding,
    source: input.source,
    createdAt: now,
    updatedAt: now,
  };

  const next = [entry, ...current];
  await writeGuestJson(GUEST_PATHS.attachmentsIndexFile, {
    attachments: next,
    updatedAt: now,
  } satisfies GuestAttachmentsIndexFile);
  return next;
}

export async function deleteGuestAttachment(
  attachmentId: string
): Promise<NovaGuestAttachmentEntry[]> {
  const current =
    (await readGuestJson<GuestAttachmentsIndexFile>(GUEST_PATHS.attachmentsIndexFile))
      ?.attachments || [];
  const target = current.find((a) => a.id === attachmentId);
  if (target) {
    await deleteGuestFile(target.relativePath);
  }
  const next = current.filter((a) => a.id !== attachmentId);
  await writeGuestJson(GUEST_PATHS.attachmentsIndexFile, {
    attachments: next,
    updatedAt: new Date().toISOString(),
  } satisfies GuestAttachmentsIndexFile);
  return next;
}

export async function exportGuestAttachmentBlobUrl(
  entry: NovaGuestAttachmentEntry
): Promise<void> {
  const raw = await readGuestFileRaw(entry.relativePath, entry.encoding);
  if (!raw) {
    throw new Error(`Allegato locale "${entry.name}" non trovato in NOVA/GUEST/.`);
  }

  let blob: Blob;
  if (entry.encoding === 'base64') {
    const clean = raw.includes(',') ? raw.split(',')[1] : raw;
    const bin = atob(clean);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    blob = new Blob([bytes], { type: entry.mimeType });
  } else {
    blob = new Blob([raw], { type: entry.mimeType });
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = entry.name;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function exportGuestLocalArchiveJson(
  brain: NovaBrain,
  preferences: NovaLocalPreferences,
  attachments: NovaGuestAttachmentEntry[]
): Promise<void> {
  const payload = {
    archiveType: 'NOVA_GUEST_LOCAL_BACKUP',
    exportedAt: new Date().toISOString(),
    rootNamespace: GUEST_ROOT_PREFIX,
    profile: {
      displayName: 'Utente Ospite',
      identity: brain.identity,
    },
    memories: brain.memories,
    chatSessions: brain.chatSessions,
    conversations: brain.conversations,
    activeChatId: brain.activeChatId,
    projects: brain.projects,
    tasks: brain.tasks,
    photoRequest: brain.photoRequest,
    settings: preferences,
    attachmentsIndex: attachments,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `nova-archivio-ospite-${new Date().toISOString().slice(0, 10)}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function clearGuestVault(): Promise<GuestHydratedVaultData> {
  if (isNativePlatform()) {
    try {
      await Filesystem.rmdir({
        path: GUEST_ROOT_PREFIX,
        directory: Directory.Data,
        recursive: true,
      });
    } catch {
      // Ignore if folder did not exist yet
    }
  } else {
    await guestIdbClearAll();
  }
  return initializeGuestVault();
}
