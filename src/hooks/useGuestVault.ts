import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  NovaBrain,
  NovaGuestAttachmentEntry,
  NovaGuestVaultStatus,
  NovaLocalPreferences,
} from '../types/nova';
import {
  calculateGuestVaultTotalBytes,
  clearGuestVault,
  DEFAULT_GUEST_PREFERENCES,
  deleteGuestAttachment,
  exportGuestAttachmentBlobUrl,
  exportGuestLocalArchiveJson,
  initializeGuestVault,
  saveGuestAttachment,
  saveGuestBrainSnapshot,
  saveGuestSettingsSnapshot,
} from '../services/novaGuestVault';
import { isNativePlatform } from '../utils/platform';

const GUEST_LAST_UID_KEY = 'NOVA_GUEST_OWNER_UID';

function mergeGuestDiskIntoCurrent(disk: NovaBrain, current: NovaBrain): NovaBrain {
  const mergeList = <T extends { id?: string }>(a: T[], b: T[], prefix: string): T[] => {
    const map = new Map<string, T>();
    a.forEach((item, i) => map.set(item.id || `${prefix}_a_${i}`, item));
    b.forEach((item, i) => {
      const k = item.id || `${prefix}_b_${i}`;
      if (!map.has(k)) map.set(k, item);
    });
    return Array.from(map.values());
  };

  const currentHasData =
    current.memories.length > 0 ||
    current.projects.length > 0 ||
    current.tasks.length > 0 ||
    current.conversations.length > 0;

  if (!currentHasData) {
    return disk;
  }

  return {
    ...disk,
    ...current,
    identity: current.identity.name ? current.identity : disk.identity,
    memories: mergeList(current.memories, disk.memories, 'mem'),
    projects: mergeList(current.projects, disk.projects, 'proj'),
    tasks: mergeList(current.tasks, disk.tasks, 'task'),
    chatSessions: mergeList(current.chatSessions || [], disk.chatSessions || [], 'chat'),
    conversations: mergeList(current.conversations, disk.conversations, 'msg'),
    activeChatId: current.activeChatId || disk.activeChatId,
    photoRequest: current.photoRequest || disk.photoRequest,
  };
}

export function useGuestVault(params: {
  enabled: boolean;
  activeUid?: string | null;
  brain: NovaBrain;
  onHydrateBrain: (brain: NovaBrain) => void;
}) {
  const { enabled, activeUid = null, brain, onHydrateBrain } = params;
  const [hydrated, setHydrated] = useState(false);
  const [preferences, setPreferences] = useState<NovaLocalPreferences>(DEFAULT_GUEST_PREFERENCES);
  const [attachments, setAttachments] = useState<NovaGuestAttachmentEntry[]>([]);
  const [status, setStatus] = useState<NovaGuestVaultStatus>(() => ({
    initialized: false,
    driver: isNativePlatform() ? 'android_private_data' : 'web_indexeddb',
    rootFolderName: 'NOVA/GUEST',
    totalBytes: 0,
    lastSavedAt: null,
    lastError: null,
  }));

  const hydratedRef = useRef(false);
  const saveTimerRef = useRef<number | null>(null);
  const latestBrainRef = useRef(brain);
  latestBrainRef.current = brain;

  const hydrateFromDisk = useCallback(async () => {
    try {
      if (activeUid) {
        try {
          const prevUid = localStorage.getItem(GUEST_LAST_UID_KEY);
          if (prevUid && prevUid !== activeUid) {
            await clearGuestVault();
          }
          localStorage.setItem(GUEST_LAST_UID_KEY, activeUid);
        } catch {
          // ignore localStorage access failures
        }
      }

      const data = await initializeGuestVault();
      onHydrateBrain(mergeGuestDiskIntoCurrent(data.brain, latestBrainRef.current));
      setPreferences(data.preferences);
      setAttachments(data.attachments);
      setStatus(data.status);
      hydratedRef.current = true;
      setHydrated(true);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Errore inizializzazione archivio locale ospite.';
      setStatus((prev) => ({ ...prev, initialized: false, lastError: msg }));
      hydratedRef.current = true;
      setHydrated(true);
    }
  }, [activeUid, onHydrateBrain]);

  useEffect(() => {
    if (!enabled) {
      hydratedRef.current = false;
      setHydrated(false);
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      setAttachments([]);
      setPreferences(DEFAULT_GUEST_PREFERENCES);
      setStatus({
        initialized: false,
        driver: isNativePlatform() ? 'android_private_data' : 'web_indexeddb',
        rootFolderName: 'NOVA/GUEST',
        totalBytes: 0,
        lastSavedAt: null,
        lastError: null,
      });
      return;
    }

    let cancelled = false;
    void (async () => {
      if (cancelled) return;
      await hydrateFromDisk();
    })();
    return () => {
      cancelled = true;
    };
  }, [enabled, activeUid, hydrateFromDisk]);

  // Debounced auto-save strictly into NOVA/GUEST/... whenever Guest brain changes
  useEffect(() => {
    if (!enabled || !hydratedRef.current) return;

    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(() => {
      saveTimerRef.current = null;
      void (async () => {
        try {
          const res = await saveGuestBrainSnapshot(latestBrainRef.current);
          setStatus((prev) => ({
            ...prev,
            initialized: true,
            totalBytes: res.totalBytes,
            lastSavedAt: res.savedAt,
            lastError: null,
          }));
        } catch (err) {
          const msg =
            err instanceof Error
              ? err.message
              : 'Impossibile salvare i dati nell’archivio locale ospite.';
          setStatus((prev) => ({ ...prev, lastError: msg }));
        }
      })();
    }, 280);

    return () => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
      }
    };
  }, [
    enabled,
    brain.identity,
    brain.memories,
    brain.chatSessions,
    brain.conversations,
    brain.activeChatId,
    brain.projects,
    brain.tasks,
    brain.photoRequest,
  ]);

  const flushNow = useCallback(async () => {
    if (!enabled || !hydratedRef.current) return;
    try {
      const res = await saveGuestBrainSnapshot(latestBrainRef.current);
      setStatus((prev) => ({
        ...prev,
        initialized: true,
        totalBytes: res.totalBytes,
        lastSavedAt: res.savedAt,
        lastError: null,
      }));
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Errore salvataggio archivio locale ospite.';
      setStatus((prev) => ({ ...prev, lastError: msg }));
    }
  }, [enabled]);

  const updatePreferences = useCallback(
    async (patch: Partial<Omit<NovaLocalPreferences, 'updatedAt'>>) => {
      if (!enabled) return;
      try {
        const next = await saveGuestSettingsSnapshot({
          ...preferences,
          ...patch,
          updatedAt: new Date().toISOString(),
        });
        setPreferences(next);
        const totalBytes = await calculateGuestVaultTotalBytes();
        setStatus((prev) => ({
          ...prev,
          totalBytes,
          lastSavedAt: next.updatedAt,
          lastError: null,
        }));
      } catch (err) {
        setStatus((prev) => ({
          ...prev,
          lastError:
            err instanceof Error ? err.message : 'Errore salvataggio preferenze ospite.',
        }));
      }
    },
    [enabled, preferences]
  );

  const saveAttachment = useCallback(
    async (input: {
      name: string;
      data: string;
      encoding: 'utf8' | 'base64';
      mimeType: string;
      source: 'photo_lab' | 'chat' | 'manual';
    }) => {
      if (!enabled) return;
      try {
        const nextList = await saveGuestAttachment(input);
        setAttachments(nextList);
        const totalBytes = await calculateGuestVaultTotalBytes();
        setStatus((prev) => ({
          ...prev,
          totalBytes,
          lastSavedAt: new Date().toISOString(),
          lastError: null,
        }));
      } catch (err) {
        setStatus((prev) => ({
          ...prev,
          lastError:
            err instanceof Error ? err.message : 'Errore salvataggio allegato ospite.',
        }));
      }
    },
    [enabled]
  );

  const removeAttachment = useCallback(
    async (attachmentId: string) => {
      if (!enabled) return;
      try {
        const nextList = await deleteGuestAttachment(attachmentId);
        setAttachments(nextList);
        const totalBytes = await calculateGuestVaultTotalBytes();
        setStatus((prev) => ({
          ...prev,
          totalBytes,
          lastSavedAt: new Date().toISOString(),
          lastError: null,
        }));
      } catch (err) {
        setStatus((prev) => ({
          ...prev,
          lastError:
            err instanceof Error ? err.message : 'Errore eliminazione allegato ospite.',
        }));
      }
    },
    [enabled]
  );

  const exportAttachment = useCallback(async (entry: NovaGuestAttachmentEntry) => {
    await exportGuestAttachmentBlobUrl(entry);
  }, []);

  const exportArchive = useCallback(async () => {
    await exportGuestLocalArchiveJson(latestBrainRef.current, preferences, attachments);
  }, [preferences, attachments]);

  const clearAllGuestData = useCallback(async () => {
    if (!enabled) return;
    try {
      const fresh = await clearGuestVault();
      onHydrateBrain(fresh.brain);
      setPreferences(fresh.preferences);
      setAttachments(fresh.attachments);
      setStatus(fresh.status);
    } catch (err) {
      setStatus((prev) => ({
        ...prev,
        lastError:
          err instanceof Error
            ? err.message
            : 'Impossibile cancellare l’archivio locale ospite.',
      }));
    }
  }, [enabled, onHydrateBrain]);

  return {
    hydrated,
    status,
    preferences,
    attachments,
    updatePreferences,
    saveAttachment,
    removeAttachment,
    exportAttachment,
    exportArchive,
    clearAllGuestData,
    flushNow,
    reloadFromDisk: hydrateFromDisk,
  };
}
