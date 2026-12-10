import type { NovaFirestoreCollectionKey } from '../types/nova';
import { authorizedFetch } from './authFetch';
import { apiUrl } from './platform';

interface PendingQuotaBuffer {
  reads: number;
  writes: number;
  deletes: number;
  collections: Partial<Record<NovaFirestoreCollectionKey, number>>;
}

const buffer: PendingQuotaBuffer = {
  reads: 0,
  writes: 0,
  deletes: 0,
  collections: {},
};

let flushTimer: number | null = null;
let flushing = false;

async function flushFirebaseQuotaBuffer(): Promise<void> {
  if (flushing) return;
  if (buffer.reads === 0 && buffer.writes === 0 && buffer.deletes === 0) {
    return;
  }

  const payload = {
    reads: buffer.reads,
    writes: buffer.writes,
    deletes: buffer.deletes,
    collections: { ...buffer.collections },
  };

  buffer.reads = 0;
  buffer.writes = 0;
  buffer.deletes = 0;
  buffer.collections = {};

  flushing = true;
  try {
    const resp = await authorizedFetch(apiUrl('/api/telemetry/firebase-quota'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!resp.ok && resp.status !== 401 && resp.status !== 403) {
      // Restore counters only on transient network/server errors
      buffer.reads += payload.reads;
      buffer.writes += payload.writes;
      buffer.deletes += payload.deletes;
      for (const [col, count] of Object.entries(payload.collections)) {
        const key = col as NovaFirestoreCollectionKey;
        buffer.collections[key] = (buffer.collections[key] || 0) + (count || 0);
      }
    }
  } catch {
    // Non-blocking telemetry
  } finally {
    flushing = false;
  }
}

function scheduleFlush(): void {
  if (typeof window === 'undefined') return;
  if (flushTimer !== null) return;
  flushTimer = window.setTimeout(() => {
    flushTimer = null;
    void flushFirebaseQuotaBuffer();
  }, 2000);
}

export function trackFirestoreQuotaOp(
  collection: NovaFirestoreCollectionKey,
  op: 'read' | 'write' | 'delete',
  units = 1
): void {
  const cleanUnits = Math.max(1, Math.floor(units));
  if (op === 'read') {
    buffer.reads += cleanUnits;
  } else if (op === 'write') {
    buffer.writes += cleanUnits;
  } else {
    buffer.deletes += cleanUnits;
  }
  buffer.collections[collection] = (buffer.collections[collection] || 0) + cleanUnits;
  scheduleFlush();
}
