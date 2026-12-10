import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { isNativePlatform } from '../utils/platform';

const IDB_NAME = 'NOVA_PRIVATE_VAULT_DB';
const IDB_STORE = 'nova_files';
const IDB_VERSION = 1;
const LS_FALLBACK_PREFIX = 'NOVA_VAULT_FILE_';

export const SCOPED_ROOT = 'NOVA' as const;

/**
 * Strictly confines all storage paths inside the private NOVA/ namespace.
 * Blocks path traversal (`..`), null bytes, OS roots, and external folders.
 */
export function resolveScopedNovaPath(rawPath: string): string {
  const cleaned = rawPath
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .trim();

  if (!cleaned || cleaned.includes('\0')) {
    throw new Error('Percorso privato NOVA non valido.');
  }

  const parts = cleaned.split('/').filter(Boolean);
  if (parts.length === 0 || parts.some((seg) => seg === '.' || seg === '..')) {
    throw new Error('Accesso consentito esclusivamente nella cartella privata NOVA/.');
  }

  const normalized =
    parts[0] === SCOPED_ROOT ? parts.join('/') : `${SCOPED_ROOT}/${parts.join('/')}`;
  if (!normalized.startsWith(`${SCOPED_ROOT}/`) && normalized !== SCOPED_ROOT) {
    throw new Error('Modalità LIMITATA: operazione esterna alla cartella NOVA bloccata.');
  }
  return normalized;
}

interface StoredRecord {
  path: string;
  data: string;
  encoding: 'utf8' | 'base64';
  size: number;
  updatedAt: string;
}

function utf8Size(str: string): number {
  return new TextEncoder().encode(str).length;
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
    req.onerror = () => reject(req.error || new Error('Errore apertura archivio NOVA.'));
  });
}

async function idbGet(path: string): Promise<StoredRecord | null> {
  try {
    const db = await openVaultDb();
    return await new Promise<StoredRecord | null>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.get(path);
      req.onsuccess = () => resolve((req.result as StoredRecord) || null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    try {
      const raw = localStorage.getItem(`${LS_FALLBACK_PREFIX}${path}`);
      return raw ? (JSON.parse(raw) as StoredRecord) : null;
    } catch {
      return null;
    }
  }
}

async function idbPut(record: StoredRecord): Promise<void> {
  if (typeof indexedDB === 'undefined') {
    localStorage.setItem(`${LS_FALLBACK_PREFIX}${record.path}`, JSON.stringify(record));
    return;
  }
  const db = await openVaultDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(IDB_STORE, 'readwrite');
    const store = tx.objectStore(IDB_STORE);
    const req = store.put(record);
    req.onsuccess = () => resolve();
    req.onerror = () =>
      reject(req.error || new Error('Errore scrittura archivio primario NOVA IndexedDB.'));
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
      // ignore
    }
  }
}

export async function ensureScopedDir(rawDir: string): Promise<void> {
  if (!isNativePlatform()) return;
  const safeDir = resolveScopedNovaPath(rawDir);
  try {
    await Filesystem.mkdir({
      path: safeDir,
      directory: Directory.Data,
      recursive: true,
    });
  } catch {
    // Directory already exists
  }
}

export async function writeScopedJson(rawPath: string, payload: unknown): Promise<void> {
  const safePath = resolveScopedNovaPath(rawPath);
  const data = JSON.stringify(payload, null, 2);

  if (isNativePlatform()) {
    const parentParts = safePath.split('/').slice(0, -1);
    if (parentParts.length > 0) {
      await ensureScopedDir(parentParts.join('/'));
    }
    await Filesystem.writeFile({
      path: safePath,
      data,
      directory: Directory.Data,
      recursive: true,
      encoding: Encoding.UTF8,
    });
    return;
  }

  await idbPut({
    path: safePath,
    data,
    encoding: 'utf8',
    size: utf8Size(data),
    updatedAt: new Date().toISOString(),
  });
}

export async function readScopedJson<T>(rawPath: string): Promise<T | null> {
  const safePath = resolveScopedNovaPath(rawPath);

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

  const record = await idbGet(safePath);
  if (!record?.data) return null;
  try {
    return JSON.parse(record.data) as T;
  } catch {
    return null;
  }
}

export async function deleteScopedFile(rawPath: string): Promise<void> {
  const safePath = resolveScopedNovaPath(rawPath);

  if (isNativePlatform()) {
    try {
      await Filesystem.deleteFile({
        path: safePath,
        directory: Directory.Data,
      });
    } catch {
      // Already deleted or missing
    }
    return;
  }

  await idbDelete(safePath);
}
