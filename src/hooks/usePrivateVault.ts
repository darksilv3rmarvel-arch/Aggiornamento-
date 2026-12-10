import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  NovaBackupVerificationSummary,
  NovaBrain,
  NovaLocalPreferences,
  NovaLocalWorkNote,
  NovaSavedFileEntry,
  NovaSyncSettings,
  NovaVaultStatus,
} from '../types/nova';
import {
  buildAndExportPreMigrationBackup,
  computeVaultBytes,
  defaultLocalPreferences,
  defaultSyncSettings,
  deleteUserFileFromPrivateVault,
  exportSinglePrivateFile,
  getActiveVaultDriver,
  initializePrivateVault,
  mirrorBrainToPrivateVault,
  persistLocalPreferences,
  persistWorkNotes,
  reconcileBrainSnapshots,
  restorePreMigrationBackupPackage,
  saveUserFileToPrivateVault,
  validatePreMigrationBackupText,
} from '../services/novaPrivateVault';

export function usePrivateVault(
  brain: NovaBrain,
  onRestoreBrain: (next: NovaBrain) => void,
  enabled = true
) {
  const [vaultStatus, setVaultStatus] = useState<NovaVaultStatus>(() => ({
    initialized: false,
    driver: getActiveVaultDriver(),
    rootFolderName: 'NOVA',
    accessMode: 'LIMITED',
    totalBytes: 0,
    lastSyncedToVaultAt: null,
    lastError: null,
  }));

  const [localPreferences, setLocalPreferences] = useState<NovaLocalPreferences>(
    defaultLocalPreferences
  );
  const [workNotes, setWorkNotes] = useState<NovaLocalWorkNote[]>([]);
  const [savedFiles, setSavedFiles] = useState<NovaSavedFileEntry[]>([]);
  const [syncSettings, setSyncSettings] = useState<NovaSyncSettings>(defaultSyncSettings);

  const brainRef = useRef(brain);
  brainRef.current = brain;
  const initDoneRef = useRef(false);

  // 1. Initialize primary private NOVA/ storage when enabled and reconcile non-destructively
  // BEFORE any write so a stale/truncated secondary localStorage never overwrites primary data.
  useEffect(() => {
    if (!enabled) {
      initDoneRef.current = false;
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const res = await initializePrivateVault();
        if (cancelled) return;

        setLocalPreferences(res.localPreferences);
        setWorkNotes(res.workNotes);
        setSavedFiles(res.savedFiles);
        setSyncSettings(res.syncSettings);

        const secondaryCurrent = brainRef.current;
        const reconciliation = reconcileBrainSnapshots(
          res.recoveredBrainFromVault,
          secondaryCurrent
        );

        onRestoreBrain(reconciliation.reconciledBrain);
        await mirrorBrainToPrivateVault(reconciliation.reconciledBrain);

        const totalBytes = await computeVaultBytes();
        if (cancelled) return;

        initDoneRef.current = true;
        setVaultStatus({
          initialized: true,
          driver: res.driver,
          rootFolderName: 'NOVA',
          accessMode: 'LIMITED',
          totalBytes,
          lastSyncedToVaultAt: new Date().toISOString(),
          lastError: null,
          reconciliationSummary: reconciliation.summaryText,
        });
      } catch (err) {
        if (cancelled) return;
        setVaultStatus((prev) => ({
          ...prev,
          initialized: true,
          lastError:
            err instanceof Error
              ? err.message
              : 'Impossibile inizializzare la cartella privata NOVA.',
        }));
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [enabled, onRestoreBrain]);

  // 2. Mirror brain updates into private NOVA/ folders (local_data/chat_history + core_brain)
  useEffect(() => {
    if (!enabled || !initDoneRef.current) return;
    const timer = window.setTimeout(() => {
      void mirrorBrainToPrivateVault(brain)
        .then((totalBytes) => {
          setVaultStatus((prev) => ({
            ...prev,
            totalBytes,
            lastSyncedToVaultAt: new Date().toISOString(),
            lastError: null,
          }));
        })
        .catch((err) => {
          setVaultStatus((prev) => ({
            ...prev,
            lastError: err instanceof Error ? err.message : 'Errore salvataggio locale NOVA.',
          }));
        });
    }, 350);

    return () => window.clearTimeout(timer);
  }, [brain, enabled]);

  const updateLocalPreferences = useCallback(
    async (patch: Partial<Omit<NovaLocalPreferences, 'updatedAt'>>) => {
      const next = await persistLocalPreferences({
        ...localPreferences,
        ...patch,
        updatedAt: new Date().toISOString(),
      });
      setLocalPreferences(next);
      const totalBytes = await computeVaultBytes();
      setVaultStatus((prev) => ({ ...prev, totalBytes }));
      return next;
    },
    [localPreferences]
  );

  const addWorkNote = useCallback(
    async (title: string, content: string, category = 'Lavoro riservato') => {
      const cleanTitle = title.trim();
      const cleanContent = content.trim();
      if (!cleanTitle && !cleanContent) return;
      const now = new Date().toISOString();
      const note: NovaLocalWorkNote = {
        id: `work_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
        title: cleanTitle || 'Nota di lavoro privata',
        content: cleanContent,
        category: category.trim() || 'Lavoro riservato',
        createdAt: now,
        updatedAt: now,
        cloudSynced: false,
      };
      const next = [note, ...workNotes];
      setWorkNotes(next);
      await persistWorkNotes(next);
      const totalBytes = await computeVaultBytes();
      setVaultStatus((prev) => ({ ...prev, totalBytes }));
    },
    [workNotes]
  );

  const deleteWorkNote = useCallback(
    async (id: string) => {
      const next = workNotes.filter((n) => n.id !== id);
      setWorkNotes(next);
      await persistWorkNotes(next);
      const totalBytes = await computeVaultBytes();
      setVaultStatus((prev) => ({ ...prev, totalBytes }));
    },
    [workNotes]
  );

  const saveUserFile = useCallback(
    async (params: {
      name: string;
      mimeType: string;
      data: string;
      encoding: 'utf8' | 'base64';
      source: NovaSavedFileEntry['source'];
    }) => {
      const nextList = await saveUserFileToPrivateVault(params);
      setSavedFiles(nextList);
      const totalBytes = await computeVaultBytes();
      setVaultStatus((prev) => ({ ...prev, totalBytes }));
      return nextList;
    },
    []
  );

  const deleteUserFile = useCallback(async (id: string) => {
    const nextList = await deleteUserFileFromPrivateVault(id);
    setSavedFiles(nextList);
    const totalBytes = await computeVaultBytes();
    setVaultStatus((prev) => ({ ...prev, totalBytes }));
  }, []);

  const exportUserFile = useCallback(async (entry: NovaSavedFileEntry) => {
    return await exportSinglePrivateFile(entry);
  }, []);

  const exportPreMigrationBackup = useCallback(async (): Promise<NovaBackupVerificationSummary> => {
    const res = await buildAndExportPreMigrationBackup({
      brain: brainRef.current,
      localPreferences,
      workNotes,
      savedFiles,
      syncSettings,
    });
    setSyncSettings(res.syncSettings);
    const totalBytes = await computeVaultBytes();
    setVaultStatus((prev) => ({ ...prev, totalBytes }));
    return res.summary;
  }, [localPreferences, workNotes, savedFiles, syncSettings]);

  const validateAndRestorePreMigrationBackup = useCallback(
    async (
      rawText: string
    ): Promise<{ ok: boolean; error?: string; summary?: NovaBackupVerificationSummary }> => {
      const check = validatePreMigrationBackupText(rawText);
      if (!check.ok || !check.pkg) {
        return { ok: false, error: check.error };
      }
      const restored = await restorePreMigrationBackupPackage(check.pkg);
      setLocalPreferences(restored.localPreferences);
      setWorkNotes(restored.workNotes);
      setSavedFiles(restored.savedFiles);
      setSyncSettings(restored.syncSettings);
      onRestoreBrain(restored.restoredBrain);

      const totalBytes = await computeVaultBytes();
      setVaultStatus((prev) => ({
        ...prev,
        totalBytes,
        lastSyncedToVaultAt: new Date().toISOString(),
        lastError: null,
      }));
      return { ok: true, summary: restored.summary };
    },
    [onRestoreBrain]
  );

  return {
    vaultStatus,
    localPreferences,
    workNotes,
    savedFiles,
    syncSettings,
    updateLocalPreferences,
    addWorkNote,
    deleteWorkNote,
    saveUserFile,
    deleteUserFile,
    exportUserFile,
    exportPreMigrationBackup,
    validateAndRestorePreMigrationBackup,
  };
}
