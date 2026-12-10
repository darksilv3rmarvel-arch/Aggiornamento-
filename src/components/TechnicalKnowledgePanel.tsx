import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  FlaskConical,
  Plus,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import type {
  KnowledgeVerificationStatus,
  TechnicalKnowledgeCategory,
  TechnicalKnowledgeEntry,
} from '../types/appBuilder';
import { TECHNICAL_CATEGORY_LABELS } from '../services/novaTechnicalKnowledgeVault';

interface TechnicalKnowledgePanelProps {
  entries: TechnicalKnowledgeEntry[];
  loaded: boolean;
  compact?: boolean;
  readOnly?: boolean;
  highlightedIds?: string[];
  onAddEntry: (input: {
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
  }) => Promise<unknown>;
  onUpdateEntry: (
    id: string,
    patch: Partial<Omit<TechnicalKnowledgeEntry, 'id' | 'createdAt' | 'version'>>
  ) => Promise<void>;
  onDeleteEntry: (id: string) => Promise<void>;
  onResetBaseline?: () => Promise<void>;
}

const VERIFICATION_LABEL: Record<KnowledgeVerificationStatus, string> = {
  verified_in_sandbox: 'Verificata in sandbox',
  verified_in_project: 'Verificata nel progetto NOVA',
  tested_experimentally: 'Testata sperimentalmente',
  documented_unverified: 'Documentata (non verificata)',
};

export const TechnicalKnowledgePanel: React.FC<TechnicalKnowledgePanelProps> = ({
  entries,
  loaded,
  compact = false,
  readOnly = false,
  highlightedIds = [],
  onAddEntry,
  onUpdateEntry,
  onDeleteEntry,
  onResetBaseline,
}) => {
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'all' | TechnicalKnowledgeCategory>('all');
  const [statusFilter, setStatusFilter] = useState<
    'all' | 'verified' | 'experimental' | 'unverified' | 'obsolete' | 'local_only' | 'external_creds'
  >('all');
  const [expandedId, setExpandedId] = useState<string | null>(highlightedIds[0] || null);
  const [showAddForm, setShowAddForm] = useState(false);

  const [title, setTitle] = useState('');
  const [category, setCategory] = useState<TechnicalKnowledgeCategory>('ai_apis');
  const [purpose, setPurpose] = useState('');
  const [usageGuide, setUsageGuide] = useState('');
  const [parametersRaw, setParametersRaw] = useState('');
  const [limitationsRaw, setLimitationsRaw] = useState('');
  const [localAlt, setLocalAlt] = useState('');
  const [exampleCode, setExampleCode] = useState('');
  const [sourceRef, setSourceRef] = useState('');
  const [versionTag, setVersionTag] = useState('');
  const [requiresCreds, setRequiresCreds] = useState(false);
  const [isSaving, setIsSaving] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editUsageGuide, setEditUsageGuide] = useState('');
  const [editLocalAlt, setEditLocalAlt] = useState('');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return entries.filter((item) => {
      if (categoryFilter !== 'all' && item.category !== categoryFilter) return false;
      if (statusFilter === 'verified') {
        if (
          item.isObsolete ||
          (item.verificationStatus !== 'verified_in_sandbox' &&
            item.verificationStatus !== 'verified_in_project')
        ) {
          return false;
        }
      } else if (statusFilter === 'experimental') {
        if (item.verificationStatus !== 'tested_experimentally' || item.isObsolete) return false;
      } else if (statusFilter === 'unverified') {
        if (item.verificationStatus !== 'documented_unverified' || item.isObsolete) return false;
      } else if (statusFilter === 'obsolete') {
        if (!item.isObsolete) return false;
      } else if (statusFilter === 'local_only') {
        if (item.requiresExternalCredentials || item.isObsolete) return false;
      } else if (statusFilter === 'external_creds') {
        if (!item.requiresExternalCredentials || item.isObsolete) return false;
      }

      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.purpose.toLowerCase().includes(q) ||
        item.usageGuide.toLowerCase().includes(q) ||
        item.integrationPattern.toLowerCase().includes(q) ||
        item.localAutonomousAlternative.toLowerCase().includes(q) ||
        (item.versionTag || '').toLowerCase().includes(q)
      );
    });
  }, [entries, search, categoryFilter, statusFilter]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !purpose.trim() || !usageGuide.trim() || isSaving) return;
    setIsSaving(true);
    try {
      await onAddEntry({
        title,
        category,
        purpose,
        usageGuide,
        requiredParameters: parametersRaw
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        limitations: limitationsRaw
          .split('\n')
          .map((s) => s.trim())
          .filter(Boolean),
        requiresExternalCredentials: requiresCreds,
        localAutonomousAlternative: localAlt,
        examples: exampleCode,
        sourceRefs: sourceRef.trim() ? [sourceRef.trim()] : ['Inserimento manuale utente'],
        versionTag: versionTag.trim() || undefined,
        verificationStatus: 'documented_unverified',
      });
      setTitle('');
      setPurpose('');
      setUsageGuide('');
      setParametersRaw('');
      setLimitationsRaw('');
      setLocalAlt('');
      setExampleCode('');
      setSourceRef('');
      setVersionTag('');
      setRequiresCreds(false);
      setShowAddForm(false);
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <BookOpen className="h-5 w-5 text-[#8CA4FF]" />
            <h3 className={compact ? 'text-base font-semibold text-[#EDF1FA]' : 'text-lg font-semibold text-[#EDF1FA]'}>
              NOVA TECHNICAL KNOWLEDGE
            </h3>
          </div>
          <p className="mt-1 text-xs text-[#9BAAC4] leading-relaxed">
            Memoria tecnica versionata separata da ricordi personali, chat e progetti. Archiviata solo in locale ({entries.length} schede verificate · 0 sync Firebase automatica).
          </p>
        </div>

        {!readOnly && (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setShowAddForm((v) => !v)}
              className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl bg-[#4F6DF5] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#5F7BFF] transition-colors cursor-pointer whitespace-nowrap"
            >
              <Plus className="h-4 w-4" />
              <span>{showAddForm ? 'Chiudi modulo' : 'Nuova conoscenza'}</span>
            </button>
            {onResetBaseline && !compact && (
              <button
                type="button"
                onClick={() => void onResetBaseline()}
                className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-white/12 bg-[#161E31] px-3 py-2 text-xs font-medium text-[#CBD5E1] hover:bg-[#1E2942] transition-colors cursor-pointer whitespace-nowrap"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                <span>Ripristina base verificata</span>
              </button>
            )}
          </div>
        )}
      </div>

      {/* Add new knowledge entry */}
      {!readOnly && showAddForm && (
        <form
          onSubmit={(e) => void handleCreate(e)}
          className="rounded-xl border border-[#4F6DF5]/35 bg-[#0E1420] p-4 space-y-3"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-[#CBD5E1] mb-1">
                Nome API, libreria o procedura
              </label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Es. Fetch REST con timeout e AbortController"
                className="min-h-[40px] w-full rounded-lg border border-white/12 bg-[#121826] px-3 py-2 text-xs text-[#EDF1FA] focus:border-[#4F6DF5] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[#CBD5E1] mb-1">
                Categoria tecnica
              </label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as TechnicalKnowledgeCategory)}
                className="min-h-[40px] w-full rounded-lg border border-white/12 bg-[#121826] px-3 py-2 text-xs text-[#EDF1FA] focus:border-[#4F6DF5] focus:outline-none"
              >
                {Object.entries(TECHNICAL_CATEGORY_LABELS).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-[11px] font-medium text-[#CBD5E1] mb-1">
              A cosa serve
            </label>
            <input
              type="text"
              required
              value={purpose}
              onChange={(e) => setPurpose(e.target.value)}
              placeholder="Scopo tecnico principale..."
              className="min-h-[40px] w-full rounded-lg border border-white/12 bg-[#121826] px-3 py-2 text-xs text-[#EDF1FA] focus:border-[#4F6DF5] focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-[11px] font-medium text-[#CBD5E1] mb-1">
              Come si utilizza / Procedura
            </label>
            <textarea
              required
              rows={2}
              value={usageGuide}
              onChange={(e) => setUsageGuide(e.target.value)}
              placeholder="Passaggi operativi o sintassi di integrazione..."
              className="w-full rounded-lg border border-white/12 bg-[#121826] p-2.5 text-xs text-[#EDF1FA] focus:border-[#4F6DF5] focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-[#CBD5E1] mb-1">
                Parametri richiesti (separati da virgola)
              </label>
              <input
                type="text"
                value={parametersRaw}
                onChange={(e) => setParametersRaw(e.target.value)}
                placeholder="url, method, signal"
                className="min-h-[40px] w-full rounded-lg border border-white/12 bg-[#121826] px-3 py-2 text-xs text-[#EDF1FA] focus:border-[#4F6DF5] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[#CBD5E1] mb-1">
                Alternativa autonoma locale
              </label>
              <input
                type="text"
                value={localAlt}
                onChange={(e) => setLocalAlt(e.target.value)}
                placeholder="Come realizzarla in locale senza servizi esterni..."
                className="min-h-[40px] w-full rounded-lg border border-white/12 bg-[#121826] px-3 py-2 text-xs text-[#EDF1FA] focus:border-[#4F6DF5] focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-medium text-[#CBD5E1] mb-1">
                Limiti noti (uno per riga)
              </label>
              <textarea
                rows={2}
                value={limitationsRaw}
                onChange={(e) => setLimitationsRaw(e.target.value)}
                placeholder="Eventuali quote, requisiti auth o vincoli browser..."
                className="w-full rounded-lg border border-white/12 bg-[#121826] p-2.5 text-xs text-[#EDF1FA] focus:border-[#4F6DF5] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] font-medium text-[#CBD5E1] mb-1">
                Esempio codice riutilizzabile
              </label>
              <textarea
                rows={2}
                value={exampleCode}
                onChange={(e) => setExampleCode(e.target.value)}
                placeholder="Snippet verificabile..."
                className="w-full rounded-lg border border-white/12 bg-[#121826] p-2.5 font-mono text-xs text-[#EDF1FA] focus:border-[#4F6DF5] focus:outline-none"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex flex-wrap items-center gap-3">
              <input
                type="text"
                value={sourceRef}
                onChange={(e) => setSourceRef(e.target.value)}
                placeholder="Fonte (es. Docs MDN / Test sandbox)"
                className="min-h-[38px] rounded-lg border border-white/12 bg-[#121826] px-3 py-1.5 text-xs text-[#EDF1FA] focus:border-[#4F6DF5] focus:outline-none"
              />
              <input
                type="text"
                value={versionTag}
                onChange={(e) => setVersionTag(e.target.value)}
                placeholder="Versione (es. v19 / API v2)"
                className="min-h-[38px] w-36 rounded-lg border border-white/12 bg-[#121826] px-3 py-1.5 text-xs text-[#EDF1FA] focus:border-[#4F6DF5] focus:outline-none"
              />
              <label className="inline-flex items-center gap-2 text-xs text-[#CBD5E1] cursor-pointer">
                <input
                  type="checkbox"
                  checked={requiresCreds}
                  onChange={(e) => setRequiresCreds(e.target.checked)}
                  className="rounded border-white/20"
                />
                <span>Richiede chiavi esterne</span>
              </label>
            </div>
            <button
              type="submit"
              disabled={isSaving}
              className="min-h-[40px] rounded-xl bg-[#4F6DF5] px-4 py-2 text-xs font-semibold text-white hover:bg-[#5F7BFF] cursor-pointer"
            >
              {isSaving ? 'Salvataggio...' : 'Salva scheda tecnica'}
            </button>
          </div>
        </form>
      )}

      {/* Search + category + verification status filter */}
      <div className="flex flex-col sm:flex-row gap-2.5">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B]" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Cerca API, framework, soluzioni errori o procedure..."
            className="min-h-[42px] w-full rounded-xl border border-white/12 bg-[#0E1420] pl-9 pr-4 py-2 text-xs text-[#EDF1FA] placeholder:text-[#64748B] focus:border-[#4F6DF5] focus:outline-none"
          />
        </div>
        <select
          aria-label="Filtra categoria tecnica"
          value={categoryFilter}
          onChange={(e) =>
            setCategoryFilter(e.target.value as 'all' | TechnicalKnowledgeCategory)
          }
          className="min-h-[42px] rounded-xl border border-white/12 bg-[#0E1420] px-3 py-2 text-xs text-[#EDF1FA] focus:border-[#4F6DF5] focus:outline-none"
        >
          <option value="all">Tutte le categorie ({entries.length})</option>
          {Object.entries(TECHNICAL_CATEGORY_LABELS).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
        <select
          aria-label="Filtra stato verifica"
          value={statusFilter}
          onChange={(e) =>
            setStatusFilter(
              e.target.value as
                | 'all'
                | 'verified'
                | 'experimental'
                | 'unverified'
                | 'obsolete'
                | 'local_only'
                | 'external_creds'
            )
          }
          className="min-h-[42px] rounded-xl border border-white/12 bg-[#0E1420] px-3 py-2 text-xs text-[#EDF1FA] focus:border-[#4F6DF5] focus:outline-none"
        >
          <option value="all">Stato: Tutti</option>
          <option value="verified">Solo verificate (sandbox / progetto)</option>
          <option value="experimental">Testate sperimentalmente</option>
          <option value="unverified">Documentate (non verificate)</option>
          <option value="local_only">Autonome locali (zero chiavi)</option>
          <option value="external_creds">Richiedono credenziali esterne</option>
          <option value="obsolete">Segnate obsolete</option>
        </select>
      </div>

      {/* Knowledge list */}
      {!loaded ? (
        <p className="text-xs text-[#9BAAC4] py-4">Caricamento memoria tecnica locale...</p>
      ) : filtered.length === 0 ? (
        <div className="rounded-xl border border-white/8 bg-[#0E1420] p-5 text-center text-xs text-[#9BAAC4]">
          Nessuna scheda tecnica trovata per questo filtro.
        </div>
      ) : (
        <div className="divide-y divide-white/8 rounded-xl border border-white/10 bg-[#0E1420] overflow-hidden">
          {filtered.map((entry) => {
            const isExpanded = expandedId === entry.id;
            const isHighlighted = highlightedIds.includes(entry.id);
            const isEditing = editingId === entry.id;

            return (
              <div
                key={entry.id}
                className={isHighlighted ? 'bg-[#131D33]/65' : 'bg-transparent'}
              >
                <div className="flex items-start justify-between gap-3 p-4">
                  <button
                    type="button"
                    onClick={() => setExpandedId(isExpanded ? null : entry.id)}
                    className="flex-1 text-left cursor-pointer min-w-0"
                  >
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[#9BAAC4] tabular-nums">
                      <span className="text-[#8CA4FF] font-medium">
                        {TECHNICAL_CATEGORY_LABELS[entry.category]}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>
                        v{entry.version}
                        {entry.versionTag ? ` (${entry.versionTag})` : ''}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span
                        className={
                          entry.isObsolete
                            ? 'text-red-300'
                            : entry.verificationStatus === 'documented_unverified'
                              ? 'text-amber-300'
                              : entry.verificationStatus === 'tested_experimentally'
                                ? 'text-sky-300'
                                : 'text-emerald-300'
                        }
                      >
                        {entry.isObsolete
                          ? 'Obsoleta'
                          : VERIFICATION_LABEL[entry.verificationStatus]}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {entry.requiresExternalCredentials
                          ? 'Credenziali esterne richieste'
                          : 'Eseguibile in locale'}
                      </span>
                      {isHighlighted && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-[#CBD8FF] font-semibold">Usata ora</span>
                        </>
                      )}
                    </div>

                    <h4
                      className={`mt-1 text-sm font-semibold ${
                        entry.isObsolete ? 'text-[#9BAAC4] line-through' : 'text-[#EDF1FA]'
                      }`}
                    >
                      {entry.title}
                    </h4>
                    <p className="mt-0.5 text-xs text-[#AAB8CE] line-clamp-2">{entry.purpose}</p>
                  </button>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => setExpandedId(isExpanded ? null : entry.id)}
                      className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-[#9BAAC4] hover:bg-white/5 hover:text-white cursor-pointer"
                      aria-label={isExpanded ? 'Comprimi scheda' : 'Espandi scheda'}
                    >
                      {isExpanded ? (
                        <ChevronUp className="h-4 w-4" />
                      ) : (
                        <ChevronDown className="h-4 w-4" />
                      )}
                    </button>
                    {!readOnly && (
                      <button
                        type="button"
                        onClick={() => void onDeleteEntry(entry.id)}
                        className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-[#7D8DA8] hover:bg-white/5 hover:text-red-400 cursor-pointer"
                        aria-label={`Elimina ${entry.title}`}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                </div>

                {isExpanded && (
                  <div className="border-t border-white/6 bg-[#0B0F19]/60 px-4 py-3.5 space-y-3 text-xs">
                    {entry.isObsolete && (
                      <div className="flex items-center gap-2 rounded-lg border border-red-500/30 bg-red-950/30 px-3 py-2 text-red-200">
                        <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                        <span>
                          Scheda segnata come obsoleta
                          {entry.obsoleteReason ? `: ${entry.obsoleteReason}` : '.'}
                        </span>
                      </div>
                    )}
                    {isEditing ? (
                      <div className="space-y-2.5">
                        <div>
                          <label className="block text-[11px] text-[#9BAAC4] mb-1">
                            Aggiorna guida all’uso
                          </label>
                          <textarea
                            rows={3}
                            value={editUsageGuide}
                            onChange={(e) => setEditUsageGuide(e.target.value)}
                            className="w-full rounded-lg border border-white/12 bg-[#121826] p-2.5 text-xs text-[#EDF1FA]"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] text-[#9BAAC4] mb-1">
                            Alternativa autonoma locale
                          </label>
                          <input
                            type="text"
                            value={editLocalAlt}
                            onChange={(e) => setEditLocalAlt(e.target.value)}
                            className="min-h-[38px] w-full rounded-lg border border-white/12 bg-[#121826] px-3 py-1.5 text-xs text-[#EDF1FA]"
                          />
                        </div>
                        <div className="flex gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              void onUpdateEntry(entry.id, {
                                usageGuide: editUsageGuide,
                                localAutonomousAlternative: editLocalAlt,
                              });
                              setEditingId(null);
                            }}
                            className="rounded-lg bg-[#4F6DF5] px-3 py-1.5 text-xs font-semibold text-white cursor-pointer"
                          >
                            Salva nuova versione
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            className="rounded-lg border border-white/12 px-3 py-1.5 text-xs text-[#CBD5E1] cursor-pointer"
                          >
                            Annulla
                          </button>
                        </div>
                      </div>
                    ) : (
                      <>
                        <div>
                          <p className="font-semibold text-[#CBD5E1]">Utilizzo e parametri</p>
                          <p className="mt-1 text-[#AAB8CE] leading-relaxed">{entry.usageGuide}</p>
                          {entry.requiredParameters.length > 0 && (
                            <p className="mt-1 font-mono text-[11px] text-[#8CA4FF]">
                              Parametri: {entry.requiredParameters.join(' · ')}
                            </p>
                          )}
                        </div>

                        {entry.localAutonomousAlternative && (
                          <div>
                            <p className="font-semibold text-emerald-300">
                              Strategia autonoma locale (riduce dipendenze esterne)
                            </p>
                            <p className="mt-1 text-[#AAB8CE]">
                              {entry.localAutonomousAlternative}
                            </p>
                          </div>
                        )}

                        {entry.limitations.length > 0 && (
                          <div>
                            <p className="font-semibold text-amber-200 flex items-center gap-1.5">
                              <ShieldAlert className="h-3.5 w-3.5" />
                              <span>Limiti e requisiti reali</span>
                            </p>
                            <ul className="mt-1 list-disc pl-4 space-y-0.5 text-[#AAB8CE]">
                              {entry.limitations.map((lim) => (
                                <li key={lim}>{lim}</li>
                              ))}
                            </ul>
                          </div>
                        )}

                        {entry.examples && (
                          <div>
                            <p className="font-semibold text-[#CBD5E1] mb-1">Esempio verificato</p>
                            <pre className="overflow-x-auto rounded-lg border border-white/8 bg-[#121826] p-2.5 font-mono text-[11px] text-[#E2E8F0]">
                              {entry.examples}
                            </pre>
                          </div>
                        )}

                        {entry.knownErrorsAndFixes.length > 0 && (
                          <div>
                            <p className="font-semibold text-[#CBD5E1]">
                              Errori noti e soluzioni verificate ({entry.knownErrorsAndFixes.length})
                            </p>
                            <div className="mt-1 space-y-1.5">
                              {entry.knownErrorsAndFixes.map((fix) => (
                                <div
                                  key={fix.id}
                                  className="rounded-lg border border-white/8 bg-[#121826] p-2.5"
                                >
                                  <p className="font-medium text-[#EDF1FA]">{fix.errorPattern}</p>
                                  <p className="mt-0.5 text-[#9BAAC4]">
                                    Soluzione: {fix.solution} · Verificata {fix.verifiedCount}x
                                  </p>
                                </div>
                              ))}
                            </div>
                          </div>
                        )}

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-white/6 text-[11px] text-[#7D8DA8]">
                          <span>Fonti: {entry.sourceRefs.join(' · ')}</span>
                          {!readOnly && (
                            <div className="flex flex-wrap items-center gap-1.5">
                              {entry.verificationStatus === 'documented_unverified' && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    void onUpdateEntry(entry.id, {
                                      verificationStatus: 'tested_experimentally',
                                    })
                                  }
                                  className="inline-flex items-center gap-1 rounded-lg border border-sky-500/35 px-2.5 py-1 text-sky-300 hover:bg-sky-500/10 cursor-pointer"
                                >
                                  <FlaskConical className="h-3 w-3" />
                                  <span>Testata sperimentalmente</span>
                                </button>
                              )}
                              {(entry.verificationStatus === 'documented_unverified' ||
                                entry.verificationStatus === 'tested_experimentally') && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    void onUpdateEntry(entry.id, {
                                      verificationStatus: 'verified_in_sandbox',
                                    })
                                  }
                                  className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/35 px-2.5 py-1 text-emerald-300 hover:bg-emerald-500/10 cursor-pointer"
                                >
                                  <Check className="h-3 w-3" />
                                  <span>Segna verificata</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() =>
                                  void onUpdateEntry(entry.id, {
                                    isObsolete: !entry.isObsolete,
                                    obsoleteReason: !entry.isObsolete
                                      ? 'Segnata manualmente come superata'
                                      : undefined,
                                  })
                                }
                                className="inline-flex items-center gap-1 rounded-lg border border-white/12 px-2.5 py-1 text-[#CBD5E1] hover:bg-white/5 cursor-pointer"
                              >
                                <Archive className="h-3 w-3 text-amber-300" />
                                <span>{entry.isObsolete ? 'Ripristina attiva' : 'Segna obsoleta'}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingId(entry.id);
                                  setEditUsageGuide(entry.usageGuide);
                                  setEditLocalAlt(entry.localAutonomousAlternative);
                                }}
                                className="inline-flex items-center gap-1 rounded-lg border border-white/12 px-2.5 py-1 text-[#CBD5E1] hover:bg-white/5 cursor-pointer"
                              >
                                <ShieldCheck className="h-3 w-3 text-[#8CA4FF]" />
                                <span>Aggiorna</span>
                              </button>
                            </div>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
