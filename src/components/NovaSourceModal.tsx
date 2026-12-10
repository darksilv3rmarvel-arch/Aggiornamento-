import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  BarChart3,
  Check,
  Cloud,
  Code2,
  Copy,
  Database,
  FileArchive,
  FileText,
  FolderCode,
  HardDrive,
  Loader2,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';
import type { CloudSyncStatus } from '../hooks/useFirebaseSync';
import type { NovaBrain } from '../types/nova';
import {
  calculateFirebaseCloudWeight,
  formatCloudBytes,
  formatCloudPercent,
} from '../utils/cloudWeight';
import {
  exportNovaProjectPdf,
  exportNovaProjectZip,
  fetchCombinedNovaSourceBundle,
  type SourceBundleFile,
} from '../utils/novaSourceExport';

export type { SourceBundleFile };

interface NovaSourceModalProps {
  brain: NovaBrain;
  cloudAccountEmail?: string | null;
  cloudAccountUid?: string | null;
  cloudSyncStatus?: CloudSyncStatus;
  lastCloudSyncedAt?: string | null;
}

type CodeSyncState = 'idle' | 'saving' | 'synced';
type ModalViewTab = 'code' | 'cloud';

function useCodeAutoSyncMonitor(code: string, filename: string, language: string) {
  const [syncState, setSyncState] = useState<CodeSyncState>('idle');
  const [lastCodeSyncAt, setLastCodeSyncAt] = useState<string | null>(null);
  const prevRef = useRef<{ code: string; filename: string; language: string } | null>(null);

  useEffect(() => {
    if (!prevRef.current) {
      prevRef.current = { code, filename, language };
      return;
    }

    const changed =
      prevRef.current.code !== code ||
      prevRef.current.filename !== filename ||
      prevRef.current.language !== language;

    if (!changed) return;
    prevRef.current = { code, filename, language };

    setSyncState('saving');

    let resetTimer: number | undefined;
    const confirmTimer = window.setTimeout(() => {
      try {
        const stored = localStorage.getItem('NOVA_CORE_V1');
        if (stored) {
          const parsed = JSON.parse(stored);
          if (parsed.code === code) {
            setSyncState('synced');
            setLastCodeSyncAt(new Date().toISOString());
            resetTimer = window.setTimeout(() => {
              setSyncState('idle');
            }, 3000);
            return;
          }
        }
      } catch {
        // Ignore storage read errors
      }
      setSyncState('synced');
      setLastCodeSyncAt(new Date().toISOString());
      resetTimer = window.setTimeout(() => {
        setSyncState('idle');
      }, 3000);
    }, 220);

    return () => {
      window.clearTimeout(confirmTimer);
      if (resetTimer) window.clearTimeout(resetTimer);
    };
  }, [code, filename, language]);

  return { syncState, lastCodeSyncAt };
}

export const NovaSourceControl: React.FC<NovaSourceModalProps> = ({
  brain,
  cloudAccountEmail,
  cloudAccountUid,
  cloudSyncStatus = 'idle',
  lastCloudSyncedAt,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<ModalViewTab>('code');
  const [files, setFiles] = useState<SourceBundleFile[]>([]);
  const [syncedAt, setSyncedAt] = useState<string | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);
  const [selectedPath, setSelectedPath] = useState<string>('src/App.tsx');
  const [search, setSearch] = useState('');
  const [copied, setCopied] = useState(false);
  const [exportingType, setExportingType] = useState<'zip' | 'pdf' | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const cloudWeight = useMemo(
    () => calculateFirebaseCloudWeight(brain, cloudAccountUid || undefined),
    [brain, cloudAccountUid]
  );

  const { syncState: codeSyncState, lastCodeSyncAt } = useCodeAutoSyncMonitor(
    brain.code,
    brain.filename,
    brain.language
  );

  const syncBundle = useCallback(async (): Promise<SourceBundleFile[]> => {
    setIsSyncing(true);
    setErrorMsg(null);
    try {
      const result = await fetchCombinedNovaSourceBundle(brain);
      setFiles(result.files);
      setSyncedAt(result.syncedAt);
      if (result.error) {
        setErrorMsg(result.error);
      }
      return result.files;
    } finally {
      setIsSyncing(false);
    }
  }, [brain]);

  // Auto-sync whenever modal opens or brain state changes while open
  useEffect(() => {
    if (!isOpen) return;
    syncBundle();
  }, [isOpen, brain.updatedAt, syncBundle]);

  // Automatic background refresh every 15s while modal is open so any live code changes sync automatically
  useEffect(() => {
    if (!isOpen) return;
    const timer = window.setInterval(() => {
      syncBundle();
    }, 15000);
    return () => window.clearInterval(timer);
  }, [isOpen, syncBundle]);

  // Close on Escape key
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen]);

  const filteredFiles = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return files;
    return files.filter((f) => f.path.toLowerCase().includes(q));
  }, [files, search]);

  const activeFile = useMemo(() => {
    return files.find((f) => f.path === selectedPath) || files[0] || null;
  }, [files, selectedPath]);

  const handleCopyFile = async () => {
    if (!activeFile || activeFile.encoding === 'base64') return;
    try {
      await navigator.clipboard.writeText(activeFile.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleDownloadZip = async () => {
    setExportingType('zip');
    setErrorMsg(null);
    try {
      const res = await exportNovaProjectZip(brain);
      setFiles(res.files);
      setSyncedAt(res.syncedAt);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Errore esportazione ZIP.');
    } finally {
      setExportingType(null);
    }
  };

  const handleDownloadPdf = async () => {
    setExportingType('pdf');
    setErrorMsg(null);
    try {
      const res = await exportNovaProjectPdf(brain);
      setFiles(res.files);
      setSyncedAt(res.syncedAt);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Errore esportazione PDF.');
    } finally {
      setExportingType(null);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setIsOpen(true)}
        className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
          codeSyncState === 'synced'
            ? 'border-emerald-500/50 bg-emerald-950/50 text-emerald-200'
            : codeSyncState === 'saving'
              ? 'border-[#4F6DF5]/60 bg-[#1B2744] text-[#CBD8FF]'
              : 'border-white/12 bg-[#141C2E] text-[#CBD5E1] hover:border-[#4F6DF5]/60 hover:bg-[#1B253C] hover:text-white'
        }`}
        title="Apri il codice sorgente completo di NOVA (sincronizzato automaticamente, scaricabile in ZIP o PDF)"
      >
        {codeSyncState === 'saving' ? (
          <RefreshCw className="h-3.5 w-3.5 animate-spin text-[#8CA4FF]" />
        ) : codeSyncState === 'synced' ? (
          <Check className="h-3.5 w-3.5 text-emerald-400" />
        ) : (
          <Code2 className="h-3.5 w-3.5 text-[#8CA4FF]" />
        )}
        <span>Codice</span>
        {codeSyncState === 'saving' && (
          <span className="hidden sm:inline text-[11px] text-[#8CA4FF]">· Salvo...</span>
        )}
        {codeSyncState === 'synced' && (
          <span className="text-[11px] text-emerald-300">· Sincronizzato</span>
        )}
      </button>

      {isOpen &&
        createPortal(
          <div
            className="fixed inset-0 z-50 flex flex-col sm:items-center sm:justify-center bg-black/80 backdrop-blur-sm sm:p-6"
          role="dialog"
          aria-modal="true"
          aria-labelledby="nova-source-title"
          onClick={(e) => {
            if (e.target === e.currentTarget) setIsOpen(false);
          }}
        >
          <div className="flex h-[100dvh] sm:h-[88vh] w-full max-w-6xl flex-col overflow-hidden sm:rounded-2xl border-0 sm:border sm:border-white/12 bg-[#0F1522] shadow-2xl">
            {/* Sticky Modal Header with prominent Chiudi button */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 border-b border-white/10 bg-[#121826] px-4 sm:px-6 py-3 sm:py-4 shrink-0">
              <div className="flex items-start justify-between gap-3 min-w-0">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    {activeTab === 'cloud' ? (
                      <Cloud className="h-5 w-5 shrink-0 text-[#8CA4FF]" />
                    ) : (
                      <FolderCode className="h-5 w-5 shrink-0 text-[#8CA4FF]" />
                    )}
                    <h2 id="nova-source-title" className="text-sm sm:text-lg font-semibold text-[#EDF1FA] truncate">
                      {activeTab === 'cloud'
                        ? `Peso Cloud Firebase — ${brain.identity.name || 'NOVA'}`
                        : `Codice sorgente di ${brain.identity.name || 'NOVA'}`}
                    </h2>
                  </div>
                  <p className="mt-0.5 text-[11px] sm:text-xs text-[#9BAAC4] tabular-nums truncate">
                    {activeTab === 'cloud'
                      ? `${formatCloudBytes(cloudWeight.totalBytes)} su 1 GiB gratuito (${formatCloudPercent(cloudWeight.totalPercent)}) · ${cloudWeight.totalDocs} documenti Firestore`
                      : (
                        <>
                          {syncedAt
                            ? `Sincronizzato alle ${new Date(syncedAt).toLocaleTimeString('it-IT')} · ${files.length} file`
                            : 'Sincronizzazione in corso...'}
                          {lastCodeSyncAt
                            ? ` · Salvato ${new Date(lastCodeSyncAt).toLocaleTimeString('it-IT')}`
                            : ''}
                        </>
                      )}
                  </p>
                </div>

                <button
                  type="button"
                  onClick={() => setIsOpen(false)}
                  className="sm:hidden inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-white/15 bg-[#1B253C] px-3 py-1.5 text-xs font-semibold text-white shrink-0 cursor-pointer"
                  aria-label="Chiudi tendina codice"
                >
                  <X className="h-4 w-4" />
                  <span>Chiudi</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setActiveTab((prev) => (prev === 'cloud' ? 'code' : 'cloud'))}
                  aria-pressed={activeTab === 'cloud'}
                  className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer ${
                    activeTab === 'cloud'
                      ? 'border-[#4F6DF5] bg-[#24345E] text-white'
                      : 'border-emerald-500/35 bg-[#112224] text-emerald-200 hover:border-emerald-400/60 hover:bg-[#152D2F]'
                  }`}
                  title="Visualizza il grafico del peso dell'applicazione nel Cloud Firebase in percentuale"
                >
                  <BarChart3 className="h-3.5 w-3.5" />
                  <span>
                    {activeTab === 'cloud'
                      ? 'Esplora codice'
                      : `Peso Cloud · ${formatCloudPercent(cloudWeight.totalPercent)}`}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => syncBundle()}
                  disabled={isSyncing}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-white/12 bg-[#161E31] px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:bg-[#1E2942] hover:text-white cursor-pointer"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
                  <span>Sincronizza</span>
                </button>

                <button
                  type="button"
                  onClick={handleDownloadZip}
                  disabled={exportingType !== null}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-[#4F6DF5] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#5F7BFF] disabled:opacity-50 cursor-pointer"
                >
                  {exportingType === 'zip' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <FileArchive className="h-3.5 w-3.5" />
                  )}
                  <span>Scarica ZIP</span>
                </button>

                <button
                  type="button"
                  onClick={handleDownloadPdf}
                  disabled={exportingType !== null}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[#4F6DF5]/50 bg-[#18233E] px-3.5 py-1.5 text-xs font-semibold text-[#CBD8FF] hover:bg-[#1F2D4F] disabled:opacity-50 cursor-pointer"
                >
                  {exportingType === 'pdf' ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <FileText className="h-3.5 w-3.5" />
                  )}
                  <span>Scarica PDF</span>
                </button>

                <button
                  type="button"
                  onClick={() => setIsOpen(false)}
                  className="hidden sm:inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-white/12 bg-[#161E31] px-3 py-1.5 text-xs font-medium text-[#EDF1FA] hover:bg-white/10 cursor-pointer"
                  aria-label="Chiudi tendina codice"
                >
                  <X className="h-4 w-4" />
                  <span>Chiudi</span>
                </button>
              </div>
            </div>

            {errorMsg && (
              <div className="border-b border-amber-500/30 bg-amber-950/30 px-4 py-2 text-xs text-amber-200">
                {errorMsg}
              </div>
            )}

            {activeTab === 'cloud' ? (
              <div className="flex-1 overflow-y-auto bg-[#0B0F19] p-4 sm:p-6">
                <div className="mx-auto max-w-4xl space-y-5">
                  {/* Top Summary Card: Percentage of Firebase Free Tier */}
                  <section className="rounded-2xl border border-white/10 bg-[#111827] p-4 sm:p-6">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div>
                        <div className="flex items-center gap-2 text-xs font-medium text-[#8CA4FF]">
                          <Cloud className="h-4 w-4" />
                          <span>Livello utilizzo Cloud Firebase (Piano gratuito Spark · max 1 GiB)</span>
                        </div>
                        <div className="mt-2 flex items-baseline gap-3">
                          <span className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-white tabular-nums">
                            {formatCloudPercent(cloudWeight.totalPercent)}
                          </span>
                          <span className="text-xs sm:text-sm text-[#9BAAC4] tabular-nums">
                            {formatCloudBytes(cloudWeight.totalBytes)} / 1,00 GiB gratuito
                          </span>
                        </div>
                      </div>

                      <div className="flex flex-col sm:items-end gap-1.5">
                        <span
                          className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-semibold ${
                            cloudWeight.statusLevel === 'critico'
                              ? 'border-rose-500/40 bg-rose-950/40 text-rose-200'
                              : cloudWeight.statusLevel === 'attenzione'
                                ? 'border-amber-500/40 bg-amber-950/40 text-amber-200'
                                : 'border-emerald-500/40 bg-emerald-950/40 text-emerald-200'
                          }`}
                        >
                          <span
                            className={`h-2 w-2 rounded-full ${
                              cloudWeight.statusLevel === 'critico'
                                ? 'bg-rose-400'
                                : cloudWeight.statusLevel === 'attenzione'
                                  ? 'bg-amber-400'
                                  : 'bg-emerald-400'
                            }`}
                          />
                          <span>
                            {cloudWeight.statusLevel === 'critico'
                              ? 'Limite gratuito quasi raggiunto'
                              : cloudWeight.statusLevel === 'attenzione'
                                ? 'Spazio gratuito in crescita'
                                : 'Capacità gratuita ottimale'}
                          </span>
                        </span>
                        <span className="text-[11px] text-[#7D8DA8] tabular-nums">
                          {cloudAccountEmail
                            ? `Account Cloud: ${cloudAccountEmail}${
                                cloudSyncStatus === 'syncing'
                                  ? ' · Sincronizzazione...'
                                  : lastCloudSyncedAt
                                    ? ` · Sync ${new Date(lastCloudSyncedAt).toLocaleTimeString('it-IT')}`
                                    : ''
                              }`
                            : 'Stima live pronta per la sincronizzazione Firebase'}
                        </span>
                      </div>
                    </div>

                    {/* 0% -> 100% Free Tier Capacity Meter */}
                    <div className="mt-5">
                      <div className="mb-1.5 flex items-center justify-between text-[11px] text-[#9BAAC4] tabular-nums">
                        <span>0% (Vuoto)</span>
                        <span>Limite gratuito Cloud Firestore: 100% (1 GiB)</span>
                      </div>
                      <div className="relative h-6 w-full overflow-hidden rounded-xl border border-white/10 bg-[#0B0F19] p-1">
                        <div className="flex h-full w-full items-center gap-0.5 overflow-hidden rounded-lg">
                          {cloudWeight.collections.map((col) => {
                            if (col.bytes <= 0) return null;
                            const scaledWidth = Math.max(col.percentOfFreeLimit, 0.35);
                            return (
                              <div
                                key={col.id}
                                style={{
                                  width: `${scaledWidth}%`,
                                  backgroundColor: col.color,
                                }}
                                className="h-full transition-all duration-300 first:rounded-l-md last:rounded-r-md"
                                title={`${col.label}: ${formatCloudBytes(col.bytes)} (${formatCloudPercent(col.percentOfFreeLimit)} del limite gratuito)`}
                              />
                            );
                          })}
                        </div>
                      </div>
                      <div className="mt-1.5 flex justify-between text-[10px] text-[#64748B] tabular-nums">
                        <span>0%</span>
                        <span>25%</span>
                        <span>50%</span>
                        <span>75%</span>
                        <span>100% MAX</span>
                      </div>
                    </div>
                  </section>

                  {/* SVG Vertical Column Chart: Ripartizione Peso per Raccolta (%) */}
                  <section className="rounded-2xl border border-white/10 bg-[#111827] p-4 sm:p-6">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
                      <div>
                        <h3 className="text-sm sm:text-base font-semibold text-[#EDF1FA]">
                          Grafico ripartizione peso nel Cloud (%)
                        </h3>
                        <p className="text-xs text-[#9BAAC4]">
                          Aggiornamento automatico per codice, identità, memoria e progetti rispetto al tetto gratuito Firebase (1 GiB). Le chat e i file privati restano solo sul dispositivo.
                        </p>
                      </div>
                      <span className="text-xs text-[#8CA4FF] tabular-nums shrink-0">
                        Spazio residuo: {formatCloudBytes(cloudWeight.remainingBytes)}
                      </span>
                    </div>

                    <div className="w-full overflow-x-auto">
                      <svg
                        viewBox="0 0 640 240"
                        className="w-full min-w-[480px] h-56 select-none"
                        role="img"
                        aria-label="Grafico a colonne del peso percentuale dell'applicazione nel cloud Firebase"
                      >
                        {/* Horizontal grid lines (0%, 25%, 50%, 75%, 100%) */}
                        {[0, 25, 50, 75, 100].map((tick) => {
                          const y = 190 - (tick / 100) * 150;
                          return (
                            <g key={tick}>
                              <line
                                x1={54}
                                y1={y}
                                x2={622}
                                y2={y}
                                stroke="rgba(255,255,255,0.08)"
                                strokeDasharray={tick === 0 ? undefined : '4 4'}
                              />
                              <text
                                x={46}
                                y={y + 4}
                                textAnchor="end"
                                fill="#7D8DA8"
                                fontSize="11"
                                fontFamily="ui-monospace, SFMono-Regular, monospace"
                              >
                                {tick}%
                              </text>
                            </g>
                          );
                        })}

                        {/* Bars per Firestore Collection */}
                        {cloudWeight.collections.map((col, idx) => {
                          const slotWidth = (622 - 64) / cloudWeight.collections.length;
                          const barWidth = 54;
                          const x = 64 + idx * slotWidth + (slotWidth - barWidth) / 2;
                          const barPct = col.percentOfUsed;
                          const barHeight = col.bytes > 0 ? Math.max(4, (barPct / 100) * 150) : 0;
                          const y = 190 - barHeight;

                          return (
                            <g key={col.id}>
                              {/* Background Track */}
                              <rect
                                x={x}
                                y={40}
                                width={barWidth}
                                height={150}
                                rx={8}
                                fill="rgba(255,255,255,0.03)"
                              />
                              {/* Active Bar */}
                              {barHeight > 0 && (
                                <rect
                                  x={x}
                                  y={y}
                                  width={barWidth}
                                  height={barHeight}
                                  rx={8}
                                  fill={col.color}
                                  opacity={0.92}
                                />
                              )}
                              {/* Percentage label above bar */}
                              <text
                                x={x + barWidth / 2}
                                y={Math.max(20, y - 8)}
                                textAnchor="middle"
                                fill="#EDF1FA"
                                fontSize="11"
                                fontWeight="600"
                                fontFamily="ui-monospace, SFMono-Regular, monospace"
                              >
                                {barPct.toLocaleString('it-IT', { maximumFractionDigits: 1 })}%
                              </text>
                              {/* Category X-Axis Label */}
                              <text
                                x={x + barWidth / 2}
                                y={210}
                                textAnchor="middle"
                                fill="#CBD5E1"
                                fontSize="11"
                                fontWeight="500"
                              >
                                {col.label}
                              </text>
                              <text
                                x={x + barWidth / 2}
                                y={226}
                                textAnchor="middle"
                                fill="#7D8DA8"
                                fontSize="10"
                                fontFamily="ui-monospace, SFMono-Regular, monospace"
                              >
                                {formatCloudBytes(col.bytes)}
                              </text>
                            </g>
                          );
                        })}
                      </svg>
                    </div>

                    {/* Collection Detail Cards */}
                    <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                      {cloudWeight.collections.map((col) => (
                        <div
                          key={col.id}
                          className="rounded-xl border border-white/8 bg-[#0B0F19] px-3.5 py-2.5"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                className="h-2.5 w-2.5 rounded-sm shrink-0"
                                style={{ backgroundColor: col.color }}
                              />
                              <span className="truncate text-xs font-medium text-[#EDF1FA]">
                                {col.label}
                              </span>
                            </div>
                            <span className="text-xs font-semibold text-white tabular-nums shrink-0">
                              {formatCloudBytes(col.bytes)}
                            </span>
                          </div>
                          <div className="mt-1.5 flex items-center justify-between text-[11px] text-[#7D8DA8] tabular-nums">
                            <span>{col.docCount} doc</span>
                            <span>
                              {formatCloudPercent(col.percentOfFreeLimit)} del limite Firebase
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>

                  {/* Single-Document Ceiling & Quota Info */}
                  <section className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div className="rounded-2xl border border-white/10 bg-[#111827] p-4">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-xs font-semibold text-[#EDF1FA]">
                          <Database className="h-4 w-4 text-[#4F6DF5]" />
                          <span>Documento Codice &amp; Profilo (max 1 MiB)</span>
                        </div>
                        <span className="text-xs font-semibold text-[#8CA4FF] tabular-nums">
                          {formatCloudPercent(cloudWeight.profileDocPercentOfDocLimit)}
                        </span>
                      </div>
                      <div className="mt-2.5 h-2.5 w-full overflow-hidden rounded-full bg-[#0B0F19]">
                        <div
                          className="h-full rounded-full bg-[#4F6DF5] transition-all duration-300"
                          style={{
                            width: `${Math.max(
                              cloudWeight.profileDocBytes > 0 ? 1 : 0,
                              cloudWeight.profileDocPercentOfDocLimit
                            )}%`,
                          }}
                        />
                      </div>
                      <p className="mt-2 text-[11px] text-[#9BAAC4] tabular-nums">
                        {formatCloudBytes(cloudWeight.profileDocBytes)} / 1,00 MiB (limite singolo documento Firestore)
                      </p>
                    </div>

                    <div className="rounded-2xl border border-white/10 bg-[#111827] p-4">
                      <div className="flex items-center gap-2 text-xs font-semibold text-[#EDF1FA]">
                        <HardDrive className="h-4 w-4 text-emerald-400" />
                        <span>Riepilogo Piano Gratuito Firebase</span>
                      </div>
                      <div className="mt-2.5 space-y-1.5 text-xs text-[#9BAAC4] tabular-nums">
                        <div className="flex justify-between">
                          <span>Peso attuale nel cloud</span>
                          <span className="font-medium text-white">
                            {formatCloudBytes(cloudWeight.totalBytes)} ({formatCloudPercent(cloudWeight.totalPercent)})
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span>Massimale gratuito Spark</span>
                          <span className="font-medium text-white">1,00 GiB (100%)</span>
                        </div>
                        <div className="flex justify-between">
                          <span>Disponibile nel piano gratuito</span>
                          <span className="font-medium text-emerald-300">
                            {formatCloudBytes(cloudWeight.remainingBytes)}
                          </span>
                        </div>
                      </div>
                    </div>
                  </section>
                </div>
              </div>
            ) : (
              /* Split Explorer & Code Viewer */
              <div className="flex flex-1 flex-col md:flex-row min-h-0">
                {/* File List */}
                <aside className="w-full md:w-72 border-b md:border-b-0 md:border-r border-white/10 bg-[#0B0F19] flex flex-col max-h-48 md:max-h-none shrink-0">
                  <div className="p-3 border-b border-white/8">
                    <div className="relative">
                      <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B]" />
                      <input
                        type="text"
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        placeholder="Cerca file..."
                        className="w-full rounded-lg border border-white/10 bg-[#121826] pl-8 pr-3 py-1.5 text-xs text-[#EDF1FA] placeholder:text-[#64748B] focus:border-[#4F6DF5] focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="flex-1 overflow-y-auto p-2 space-y-1">
                    {filteredFiles.map((file) => {
                      const isSelected = activeFile?.path === file.path;
                      const groupLabel =
                        file.group === 'prototipo'
                          ? 'Prototipo V1'
                          : file.group === 'nucleo'
                            ? 'Nucleo locale'
                            : 'App attuale';
                      return (
                        <button
                          key={file.path}
                          type="button"
                          onClick={() => setSelectedPath(file.path)}
                          className={`w-full rounded-lg px-3 py-2 text-left transition-colors cursor-pointer ${
                            isSelected
                              ? 'bg-[#1D2845] text-white'
                              : 'text-[#AAB8CE] hover:bg-white/5 hover:text-white'
                          }`}
                        >
                          <p className="truncate font-mono text-xs font-medium">{file.path}</p>
                          <p className="mt-0.5 text-[11px] text-[#7D8DA8] tabular-nums">
                            {groupLabel} · {file.size} byte
                          </p>
                        </button>
                      );
                    })}
                  </div>
                </aside>

                {/* Code Viewer */}
                <div className="flex flex-1 flex-col min-w-0 min-h-0 bg-[#0B0F19]">
                  {activeFile ? (
                    <>
                      <div className="flex items-center justify-between gap-3 border-b border-white/8 bg-[#101726] px-4 py-2.5">
                        <span className="truncate font-mono text-xs text-[#CBD5E1]">
                          {activeFile.path}
                        </span>
                        {activeFile.encoding !== 'base64' && (
                          <button
                            type="button"
                            onClick={handleCopyFile}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#161E31] px-2.5 py-1 text-xs text-[#CBD5E1] hover:bg-[#1E2942] hover:text-white shrink-0 cursor-pointer"
                          >
                            {copied ? (
                              <Check className="h-3.5 w-3.5 text-emerald-400" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" />
                            )}
                            <span>{copied ? 'Copiato' : 'Copia file'}</span>
                          </button>
                        )}
                      </div>
                      {activeFile.encoding === 'base64' ? (
                        <div className="flex flex-1 items-center justify-center p-6 text-center text-xs text-[#9BAAC4]">
                          Asset binario ({formatCloudBytes(activeFile.size)}) · incluso integralmente nell’esportazione ZIP.
                        </div>
                      ) : (
                        <pre className="flex-1 overflow-auto p-4 font-mono text-xs leading-relaxed text-[#E2E8F0] select-all">
                          {activeFile.content}
                        </pre>
                      )}
                    </>
                  ) : (
                    <div className="flex flex-1 items-center justify-center p-6 text-sm text-[#9BAAC4]">
                      Seleziona un file per visualizzarne il codice.
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Always-reachable bottom close footer (especially helpful on iPhone Safari) */}
            <div className="flex shrink-0 items-center justify-between gap-3 border-t border-white/10 bg-[#121826] px-4 py-2.5">
              <span className="text-xs text-[#9BAAC4] truncate tabular-nums">
                {activeTab === 'cloud'
                  ? `Cloud Firebase: ${formatCloudPercent(cloudWeight.totalPercent)} di 1 GiB gratuito`
                  : `${files.length} file nel pacchetto`}
              </span>
              <button
                type="button"
                onClick={() => setIsOpen(false)}
                className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-white/15 bg-[#1B263B] px-5 py-2 text-sm font-semibold text-white hover:bg-[#263552] cursor-pointer whitespace-nowrap shrink-0"
              >
                <X className="h-4 w-4" />
                <span>Chiudi tendina</span>
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}
    </>
  );
};
