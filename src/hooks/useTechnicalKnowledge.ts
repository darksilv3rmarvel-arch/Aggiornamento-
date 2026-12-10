import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  KnowledgeVerificationStatus,
  TechnicalKnowledgeCategory,
  TechnicalKnowledgeEntry,
} from '../types/appBuilder';
import {
  buildKnowledgeEntry,
  createVerifiedInitialTechnicalKnowledge,
  findRelevantTechnicalKnowledge,
  loadTechnicalKnowledgeStore,
  saveTechnicalKnowledgeStore,
} from '../services/novaTechnicalKnowledgeVault';

export function useTechnicalKnowledge(enabled = true) {
  const [entries, setEntries] = useState<TechnicalKnowledgeEntry[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [lastUpdatedAt, setLastUpdatedAt] = useState<string | null>(null);

  const entriesRef = useRef(entries);
  entriesRef.current = entries;

  useEffect(() => {
    if (!enabled) {
      setEntries([]);
      setLoaded(false);
      setLastUpdatedAt(null);
      return;
    }
    let cancelled = false;
    (async () => {
      const store = await loadTechnicalKnowledgeStore();
      if (cancelled) return;
      setEntries(store.entries);
      setLastUpdatedAt(store.updatedAt);
      setLoaded(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [enabled]);

  const persist = useCallback(async (next: TechnicalKnowledgeEntry[]) => {
    setEntries(next);
    const saved = await saveTechnicalKnowledgeStore(next);
    setLastUpdatedAt(saved.updatedAt);
  }, []);

  const addKnowledgeEntry = useCallback(
    async (input: {
      title: string;
      category: TechnicalKnowledgeCategory;
      purpose: string;
      capabilities?: string[];
      usageGuide: string;
      requiredParameters?: string[];
      limitations?: string[];
      requiresExternalCredentials?: boolean;
      alternatives?: string[];
      integrationPattern?: string;
      localAutonomousAlternative?: string;
      examples?: string;
      verifiedProcedures?: string[];
      sourceRefs?: string[];
      verificationStatus?: KnowledgeVerificationStatus;
      versionTag?: string;
      documentationUrl?: string;
      dependencies?: string[];
    }) => {
      const created = buildKnowledgeEntry(input);
      const next = [created, ...entriesRef.current];
      await persist(next);
      return created;
    },
    [persist]
  );

  const updateKnowledgeEntry = useCallback(
    async (
      id: string,
      patch: Partial<Omit<TechnicalKnowledgeEntry, 'id' | 'createdAt' | 'version'>>
    ) => {
      const now = new Date().toISOString();
      const next = entriesRef.current.map((entry) => {
        if (entry.id !== id) return entry;
        const nextStatus = patch.verificationStatus ?? entry.verificationStatus;
        return {
          ...entry,
          ...patch,
          version: entry.version + 1,
          updatedAt: now,
          ...(nextStatus !== 'documented_unverified' && !entry.verifiedAt ? { verifiedAt: now } : {}),
        };
      });
      await persist(next);
    },
    [persist]
  );

  const deleteKnowledgeEntry = useCallback(
    async (id: string) => {
      const next = entriesRef.current.filter((e) => e.id !== id);
      await persist(next);
    },
    [persist]
  );

  const recordVerifiedProcedure = useCallback(
    async (params: {
      title: string;
      category: TechnicalKnowledgeCategory;
      purpose: string;
      procedure: string;
      integrationPattern?: string;
      localAutonomousAlternative?: string;
      sourceRef: string;
      example?: string;
      requiresExternalCredentials?: boolean;
    }): Promise<TechnicalKnowledgeEntry> => {
      const now = new Date().toISOString();
      const cleanTitle = params.title.trim();
      const existing = entriesRef.current.find(
        (e) => e.title.toLowerCase() === cleanTitle.toLowerCase()
      );

      if (existing) {
        const hasProc = existing.verifiedProcedures.includes(params.procedure);
        const updated: TechnicalKnowledgeEntry = {
          ...existing,
          purpose: params.purpose || existing.purpose,
          integrationPattern: params.integrationPattern || existing.integrationPattern,
          localAutonomousAlternative:
            params.localAutonomousAlternative || existing.localAutonomousAlternative,
          examples: params.example || existing.examples,
          verifiedProcedures: hasProc
            ? existing.verifiedProcedures
            : [...existing.verifiedProcedures, params.procedure],
          sourceRefs: existing.sourceRefs.includes(params.sourceRef)
            ? existing.sourceRefs
            : [...existing.sourceRefs, params.sourceRef],
          verificationStatus: 'verified_in_sandbox',
          verifiedAt: now,
          version: existing.version + 1,
          updatedAt: now,
        };
        const next = entriesRef.current.map((e) => (e.id === existing.id ? updated : e));
        await persist(next);
        return updated;
      }

      const created = buildKnowledgeEntry({
        title: cleanTitle,
        category: params.category,
        purpose: params.purpose,
        usageGuide: params.procedure,
        integrationPattern: params.integrationPattern,
        localAutonomousAlternative: params.localAutonomousAlternative,
        examples: params.example,
        verifiedProcedures: [params.procedure],
        sourceRefs: [params.sourceRef],
        requiresExternalCredentials: Boolean(params.requiresExternalCredentials),
        verificationStatus: 'verified_in_sandbox',
      });
      await persist([created, ...entriesRef.current]);
      return created;
    },
    [persist]
  );

  const recordVerifiedErrorFix = useCallback(
    async (params: {
      errorPattern: string;
      cause: string;
      solution: string;
      sourceRef: string;
    }): Promise<TechnicalKnowledgeEntry> => {
      const now = new Date().toISOString();
      const normPattern = params.errorPattern.trim().toLowerCase();
      const target =
        entriesRef.current.find((e) =>
          e.knownErrorsAndFixes.some((f) => f.errorPattern.toLowerCase() === normPattern)
        ) || entriesRef.current.find((e) => e.id === 'tk_runtime_fixes_log');

      if (target) {
        const existingFix = target.knownErrorsAndFixes.find(
          (f) => f.errorPattern.toLowerCase() === normPattern
        );
        const nextFixes = existingFix
          ? target.knownErrorsAndFixes.map((f) =>
              f.id === existingFix.id
                ? {
                    ...f,
                    solution: params.solution,
                    verifiedCount: f.verifiedCount + 1,
                    lastVerifiedAt: now,
                  }
                : f
            )
          : [
              ...target.knownErrorsAndFixes,
              {
                id: `fix_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`,
                errorPattern: params.errorPattern.trim(),
                cause: params.cause.trim(),
                solution: params.solution.trim(),
                verifiedCount: 1,
                lastVerifiedAt: now,
              },
            ];

        const updated: TechnicalKnowledgeEntry = {
          ...target,
          knownErrorsAndFixes: nextFixes,
          sourceRefs: target.sourceRefs.includes(params.sourceRef)
            ? target.sourceRefs
            : [...target.sourceRefs, params.sourceRef],
          verificationStatus: 'verified_in_sandbox',
          verifiedAt: now,
          version: target.version + 1,
          updatedAt: now,
        };
        await persist(entriesRef.current.map((e) => (e.id === target.id ? updated : e)));
        return updated;
      }

      const created = buildKnowledgeEntry({
        id: 'tk_runtime_fixes_log',
        title: 'Registro Soluzioni Errori Compilazione & Sandbox',
        category: 'debugging_fixes',
        purpose: 'Archiviare errori reali incontrati nelle compilazioni sandbox e relative soluzioni verificate.',
        usageGuide: 'Consultata automaticamente dal motore CREA LA MIA APP prima di applicare correzioni.',
        localAutonomousAlternative: 'Tutte le soluzioni qui registrate sono applicabili direttamente sul codice locale.',
        sourceRefs: [params.sourceRef],
        verificationStatus: 'verified_in_sandbox',
      });
      created.knownErrorsAndFixes = [
        {
          id: `fix_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`,
          errorPattern: params.errorPattern.trim(),
          cause: params.cause.trim(),
          solution: params.solution.trim(),
          verifiedCount: 1,
          lastVerifiedAt: now,
        },
      ];
      await persist([created, ...entriesRef.current]);
      return created;
    },
    [persist]
  );

  const resetToVerifiedBaseline = useCallback(async () => {
    const baseline = createVerifiedInitialTechnicalKnowledge();
    await persist(baseline);
  }, [persist]);

  const queryRelevant = useCallback((queryText: string, limit = 4) => {
    return findRelevantTechnicalKnowledge(entriesRef.current, queryText, limit);
  }, []);

  return {
    entries,
    loaded,
    lastUpdatedAt,
    addKnowledgeEntry,
    updateKnowledgeEntry,
    deleteKnowledgeEntry,
    recordVerifiedProcedure,
    recordVerifiedErrorFix,
    resetToVerifiedBaseline,
    queryRelevant,
  };
}
