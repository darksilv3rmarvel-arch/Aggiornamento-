import type { NovaBrain } from '../types/nova';

// Firebase Spark (Free Tier) Cloud Firestore storage ceiling: 1 GiB
export const FIREBASE_FREE_LIMIT_BYTES = 1024 * 1024 * 1024; // 1,073,741,824 bytes
// Firebase Firestore single-document ceiling: 1 MiB
export const FIRESTORE_DOC_LIMIT_BYTES = 1024 * 1024; // 1,048,576 bytes

const textEncoder = new TextEncoder();

function utf8ByteLength(str: string): number {
  return textEncoder.encode(str).length;
}

function clampStr(val: unknown, max: number): string {
  return typeof val === 'string' ? val.slice(0, max) : '';
}

function firestoreStringFieldBytes(fieldName: string, value: string): number {
  return utf8ByteLength(fieldName) + 1 + utf8ByteLength(value) + 1;
}

function firestoreBoolFieldBytes(fieldName: string): number {
  return utf8ByteLength(fieldName) + 1 + 1;
}

function firestoreTimestampFieldBytes(fieldName: string): number {
  return utf8ByteLength(fieldName) + 1 + 8;
}

function firestoreDocNameBytes(segments: string[]): number {
  let total = 16;
  for (const seg of segments) {
    total += utf8ByteLength(seg) + 1;
  }
  return total;
}

export interface CloudCollectionMetric {
  id: 'profile_code' | 'memories' | 'projects_tasks';
  label: string;
  collectionPath: string;
  bytes: number;
  docCount: number;
  percentOfFreeLimit: number;
  percentOfUsed: number;
  color: string;
}

export interface CloudWeightBreakdown {
  totalBytes: number;
  freeLimitBytes: number;
  remainingBytes: number;
  totalPercent: number;
  profileDocBytes: number;
  profileDocPercentOfDocLimit: number;
  totalDocs: number;
  collections: CloudCollectionMetric[];
  statusLevel: 'ottimale' | 'attenzione' | 'critico';
}

export function calculateFirebaseCloudWeight(
  brain: NovaBrain,
  uid = 'nova_user_default_uid_28ch'
): CloudWeightBreakdown {
  const safeUid = uid || 'nova_user_default_uid_28ch';

  // 1. users/{uid}/private/profile (includes brain.code up to 200k chars + identity + settings)
  const profileNameBytes = firestoreDocNameBytes(['users', safeUid, 'private', 'profile']);
  const codeText = clampStr(brain.code || '', 200000);
  const profileFieldsBytes =
    firestoreStringFieldBytes('ownerId', safeUid) +
    firestoreStringFieldBytes('email', 'utente@nova.local') +
    firestoreStringFieldBytes('displayName', brain.identity.name || 'Utente') +
    firestoreStringFieldBytes('identityName', clampStr(brain.identity.name || 'NOVA', 80)) +
    firestoreStringFieldBytes('personality', clampStr(brain.identity.personality || '', 1000)) +
    firestoreStringFieldBytes('voiceName', brain.identity.voiceName || 'Kore') +
    firestoreStringFieldBytes('code', codeText) +
    firestoreStringFieldBytes('filename', clampStr(brain.filename || 'mio_progetto.html', 120)) +
    firestoreStringFieldBytes('language', brain.language || 'HTML') +
    firestoreStringFieldBytes('photoRequest', clampStr(brain.photoRequest || '', 1000)) +
    firestoreTimestampFieldBytes('createdAt') +
    firestoreTimestampFieldBytes('updatedAt');
  const profileBytes = 32 + profileNameBytes + profileFieldsBytes;

  // Conversations & chatSessions stay strictly local in NOVA/ (0 bytes synced to cloud)

  // 4. users/{uid}/memories (up to 200 synced memories, excluding client-only embedding vectors)
  let memoriesBytes = 0;
  const syncedMemories = brain.memories.slice(0, 200);
  for (let i = 0; i < syncedMemories.length; i++) {
    const mem = syncedMemories[i];
    const text = clampStr((mem.text || '').trim(), 2000);
    if (!text) continue;
    const docId = (mem.id || `mem_${i}`).slice(0, 120);
    memoriesBytes +=
      32 +
      firestoreDocNameBytes(['users', safeUid, 'memories', docId]) +
      firestoreStringFieldBytes('ownerId', safeUid) +
      firestoreStringFieldBytes('text', text) +
      firestoreStringFieldBytes('category', clampStr(mem.category || 'Personale', 60)) +
      firestoreStringFieldBytes('date', clampStr(mem.date || '', 64)) +
      firestoreTimestampFieldBytes('createdAt') +
      firestoreTimestampFieldBytes('updatedAt');
  }

  // 5. users/{uid}/projects (up to 100) + users/{uid}/tasks (up to 150)
  let projectsTasksBytes = 0;
  const syncedProjects = brain.projects.slice(0, 100);
  let projTaskDocs = 0;
  for (let i = 0; i < syncedProjects.length; i++) {
    const proj = syncedProjects[i];
    const name = clampStr((proj.name || '').trim(), 160);
    if (!name) continue;
    projTaskDocs += 1;
    const docId = (proj.id || `proj_${i}`).slice(0, 120);
    projectsTasksBytes +=
      32 +
      firestoreDocNameBytes(['users', safeUid, 'projects', docId]) +
      firestoreStringFieldBytes('ownerId', safeUid) +
      firestoreStringFieldBytes('name', name) +
      firestoreStringFieldBytes('description', clampStr(proj.description || '', 3000)) +
      firestoreStringFieldBytes('status', proj.status || 'attivo') +
      firestoreStringFieldBytes('date', clampStr(proj.date || '', 64)) +
      firestoreTimestampFieldBytes('createdAt') +
      firestoreTimestampFieldBytes('updatedAt');
  }
  const syncedTasks = brain.tasks.slice(0, 150);
  for (let i = 0; i < syncedTasks.length; i++) {
    const task = syncedTasks[i];
    const text = clampStr((task.text || '').trim(), 500);
    if (!text) continue;
    projTaskDocs += 1;
    const docId = (task.id || `task_${i}`).slice(0, 120);
    projectsTasksBytes +=
      32 +
      firestoreDocNameBytes(['users', safeUid, 'tasks', docId]) +
      firestoreStringFieldBytes('ownerId', safeUid) +
      firestoreStringFieldBytes('text', text) +
      firestoreBoolFieldBytes('done') +
      firestoreTimestampFieldBytes('createdAt') +
      firestoreTimestampFieldBytes('updatedAt');
  }

  const totalBytes = profileBytes + memoriesBytes + projectsTasksBytes;
  const safeUsed = Math.max(totalBytes, 1);
  const totalPercent = Math.min(100, (totalBytes / FIREBASE_FREE_LIMIT_BYTES) * 100);
  const remainingBytes = Math.max(0, FIREBASE_FREE_LIMIT_BYTES - totalBytes);

  const rawCollections: Array<
    Omit<CloudCollectionMetric, 'percentOfFreeLimit' | 'percentOfUsed'>
  > = [
    {
      id: 'profile_code',
      label: 'Codice & Profilo',
      collectionPath: 'private/profile',
      bytes: profileBytes,
      docCount: 1,
      color: '#4F6DF5',
    },
    {
      id: 'memories',
      label: 'Memoria AI',
      collectionPath: 'memories',
      bytes: memoriesBytes,
      docCount: syncedMemories.length,
      color: '#10B981',
    },
    {
      id: 'projects_tasks',
      label: 'Progetti & Attività',
      collectionPath: 'projects + tasks',
      bytes: projectsTasksBytes,
      docCount: projTaskDocs,
      color: '#F59E0B',
    },
  ];

  const collections: CloudCollectionMetric[] = rawCollections.map((c) => ({
    ...c,
    percentOfFreeLimit: Math.min(100, (c.bytes / FIREBASE_FREE_LIMIT_BYTES) * 100),
    percentOfUsed: totalBytes > 0 ? (c.bytes / safeUsed) * 100 : 0,
  }));

  const statusLevel: CloudWeightBreakdown['statusLevel'] =
    totalPercent >= 85 ? 'critico' : totalPercent >= 60 ? 'attenzione' : 'ottimale';

  return {
    totalBytes,
    freeLimitBytes: FIREBASE_FREE_LIMIT_BYTES,
    remainingBytes,
    totalPercent,
    profileDocBytes: profileBytes,
    profileDocPercentOfDocLimit: Math.min(100, (profileBytes / FIRESTORE_DOC_LIMIT_BYTES) * 100),
    totalDocs: 1 + syncedMemories.length + projTaskDocs,
    collections,
    statusLevel,
  };
}

export function formatCloudBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toLocaleString('it-IT', { maximumFractionDigits: 1 })} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toLocaleString('it-IT', { maximumFractionDigits: 2 })} MB`;
  const gb = mb / 1024;
  return `${gb.toLocaleString('it-IT', { maximumFractionDigits: 3 })} GiB`;
}

export function formatCloudPercent(pct: number): string {
  if (pct <= 0) return '0%';
  if (pct < 0.001) return `${pct.toLocaleString('it-IT', { minimumFractionDigits: 5, maximumFractionDigits: 5 })}%`;
  if (pct < 0.1) return `${pct.toLocaleString('it-IT', { minimumFractionDigits: 4, maximumFractionDigits: 4 })}%`;
  if (pct < 10) return `${pct.toLocaleString('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`;
  return `${pct.toLocaleString('it-IT', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
}
