import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  collection,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  Timestamp,
  writeBatch,
} from 'firebase/firestore';
import {
  Activity,
  AlertCircle,
  BarChart3,
  Cpu,
  RefreshCw,
  Users,
  Zap,
} from 'lucide-react';
import { db, handleFirestoreError, OperationType } from '../firebase';
import type {
  NovaUsageDailyPoint,
  NovaUsageFeature,
  NovaUsageStatisticsPayload,
  NovaUserAccountRecord,
} from '../types/nova';
import { authorizedFetch } from '../utils/authFetch';
import { apiUrl } from '../utils/platform';
import { trackFirestoreQuotaOp } from '../utils/firebaseQuotaTracker';

type RangeDays = 7 | 14 | 30;
type ChartMetricMode = 'both' | 'users' | 'tokens';

interface UsageStatisticsSectionProps {
  managerUid: string;
  accounts: NovaUserAccountRecord[];
  refreshSignal?: number;
}

interface FirestoreUsageDailyDoc {
  date: string;
  activeUsers: number;
  aiRequests: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  chatTokens?: number;
  voiceTokens?: number;
  photoTokens?: number;
  codeTokens?: number;
  memoryTokens?: number;
  createdAt?: Timestamp;
}

const FEATURE_LABELS: Record<NovaUsageFeature, string> = {
  chat: 'Chat NOVA',
  voice: 'Voce & Live',
  photo: 'Studio Foto',
  code: 'Code Lab',
  memory: 'Memoria AI',
};

function formatCompactNumber(value: number): string {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(value >= 10_000 ? 0 : 1)}k`;
  return String(value);
}

function formatFullNumber(value: number): string {
  return value.toLocaleString('it-IT');
}

function formatShortDayLabel(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  if (!y || !m || !d) return dateKey;
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  return dt.toLocaleDateString('it-IT', {
    day: '2-digit',
    month: 'short',
    timeZone: 'UTC',
  });
}

function toRomeDateKey(isoStr?: string): string | null {
  if (!isoStr) return null;
  const dt = new Date(isoStr);
  if (Number.isNaN(dt.getTime())) return null;
  try {
    const formatted = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Rome',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(dt);
    return /^\d{4}-\d{2}-\d{2}$/.test(formatted) ? formatted : dt.toISOString().slice(0, 10);
  } catch {
    return dt.toISOString().slice(0, 10);
  }
}

export const UsageStatisticsSection: React.FC<UsageStatisticsSectionProps> = ({
  managerUid,
  accounts,
  refreshSignal = 0,
}) => {
  const [rangeDays, setRangeDays] = useState<RangeDays>(14);
  const [metricMode, setMetricMode] = useState<ChartMetricMode>('both');
  const [statsData, setStatsData] = useState<NovaUsageStatisticsPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [hoveredDate, setHoveredDate] = useState<string | null>(null);
  const [showDailyTable, setShowDailyTable] = useState(false);

  const accountLoginsByDate = useMemo(() => {
    const map = new Map<string, Set<string>>();
    for (const acc of accounts) {
      const dateKey = toRomeDateKey(acc.lastLoginAt);
      if (!dateKey) continue;
      if (!map.has(dateKey)) map.set(dateKey, new Set());
      map.get(dateKey)!.add(acc.uid);
    }
    return map;
  }, [accounts]);

  const loadUsageStats = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);

    try {
      const serverResp = await authorizedFetch(
        apiUrl(`/api/admin/usage-stats?days=${rangeDays}`),
        { cache: 'no-store' }
      );
      if (!serverResp.ok) {
        const errBody = (await serverResp.json().catch(() => ({}))) as { error?: string };
        throw new Error(
          errBody.error || `Impossibile caricare le statistiche (${serverResp.status}).`
        );
      }

      const serverPayload = (await serverResp.json()) as NovaUsageStatisticsPayload;

      // Read bounded historical daily snapshots from Firestore (Manager-only)
      const firestoreMap = new Map<string, FirestoreUsageDailyDoc>();
      try {
        const q = query(
          collection(db, 'usageDaily'),
          orderBy('date', 'desc'),
          limit(30)
        );
        const snap = await getDocs(q);
        trackFirestoreQuotaOp('usageDaily', 'read', Math.max(1, snap.size));
        snap.docs.forEach((docSnap) => {
          const d = docSnap.data() as Partial<FirestoreUsageDailyDoc>;
          const dateKey = typeof d.date === 'string' ? d.date : docSnap.id;
          if (/^\d{4}-\d{2}-\d{2}$/.test(dateKey)) {
            firestoreMap.set(dateKey, {
              date: dateKey,
              activeUsers: Number(d.activeUsers) || 0,
              aiRequests: Number(d.aiRequests) || 0,
              promptTokens: Number(d.promptTokens) || 0,
              completionTokens: Number(d.completionTokens) || 0,
              totalTokens: Number(d.totalTokens) || 0,
              chatTokens: Number(d.chatTokens) || 0,
              voiceTokens: Number(d.voiceTokens) || 0,
              photoTokens: Number(d.photoTokens) || 0,
              codeTokens: Number(d.codeTokens) || 0,
              memoryTokens: Number(d.memoryTokens) || 0,
              createdAt: d.createdAt instanceof Timestamp ? d.createdAt : undefined,
            });
          }
        });
      } catch (fsErr) {
        const msg = fsErr instanceof Error ? fsErr.message : String(fsErr);
        if (msg.toLowerCase().includes('missing or insufficient permissions')) {
          try {
            handleFirestoreError(fsErr, OperationType.LIST, 'usageDaily');
          } catch {
            // Keep server analytics visible while noting Firestore sync status quietly
          }
        }
      }

      // Merge server live data + Firestore historical snapshots + real login dates
      const mergedSeries: NovaUsageDailyPoint[] = serverPayload.series.map((point) => {
        const fsDoc = firestoreMap.get(point.date);
        const loginCount = accountLoginsByDate.get(point.date)?.size ?? 0;

        const mergedActiveUsers = Math.max(
          point.activeUsers,
          fsDoc?.activeUsers ?? 0,
          loginCount
        );
        const mergedTotalTokens = Math.max(point.totalTokens, fsDoc?.totalTokens ?? 0);
        const mergedPromptTokens = Math.max(point.promptTokens, fsDoc?.promptTokens ?? 0);
        const mergedCompletionTokens = Math.max(
          point.completionTokens,
          fsDoc?.completionTokens ?? 0
        );
        const mergedRequests = Math.max(point.aiRequests, fsDoc?.aiRequests ?? 0);

        return {
          date: point.date,
          activeUsers: mergedActiveUsers,
          aiRequests: mergedRequests,
          promptTokens: mergedPromptTokens,
          completionTokens: mergedCompletionTokens,
          totalTokens: mergedTotalTokens,
          byFeature: {
            chat: Math.max(point.byFeature.chat, fsDoc?.chatTokens ?? 0),
            voice: Math.max(point.byFeature.voice, fsDoc?.voiceTokens ?? 0),
            photo: Math.max(point.byFeature.photo, fsDoc?.photoTokens ?? 0),
            code: Math.max(point.byFeature.code, fsDoc?.codeTokens ?? 0),
            memory: Math.max(point.byFeature.memory, fsDoc?.memoryTokens ?? 0),
          },
        };
      });

      // Recompute summary metrics from merged series
      const todayPoint = mergedSeries[mergedSeries.length - 1];
      let totalAiRequests = 0;
      let totalPromptTokens = 0;
      let totalCompletionTokens = 0;
      let totalTokens = 0;
      let peakActiveUsersDay: { date: string; activeUsers: number } | null = null;
      let peakTokensDay: { date: string; totalTokens: number } | null = null;
      const byFeature: Record<NovaUsageFeature, number> = {
        chat: 0,
        voice: 0,
        photo: 0,
        code: 0,
        memory: 0,
      };

      for (const p of mergedSeries) {
        totalAiRequests += p.aiRequests;
        totalPromptTokens += p.promptTokens;
        totalCompletionTokens += p.completionTokens;
        totalTokens += p.totalTokens;
        byFeature.chat += p.byFeature.chat;
        byFeature.voice += p.byFeature.voice;
        byFeature.photo += p.byFeature.photo;
        byFeature.code += p.byFeature.code;
        byFeature.memory += p.byFeature.memory;
        if (
          p.activeUsers > 0 &&
          (!peakActiveUsersDay || p.activeUsers > peakActiveUsersDay.activeUsers)
        ) {
          peakActiveUsersDay = { date: p.date, activeUsers: p.activeUsers };
        }
        if (p.totalTokens > 0 && (!peakTokensDay || p.totalTokens > peakTokensDay.totalTokens)) {
          peakTokensDay = { date: p.date, totalTokens: p.totalTokens };
        }
      }

      const uniqueActiveUsersInRange = Math.max(
        serverPayload.summary.uniqueActiveUsersInRange,
        todayPoint?.activeUsers ?? 0,
        peakActiveUsersDay?.activeUsers ?? 0
      );

      setStatsData({
        ...serverPayload,
        series: mergedSeries,
        summary: {
          ...serverPayload.summary,
          todayActiveUsers: todayPoint?.activeUsers ?? 0,
          todayTokens: todayPoint?.totalTokens ?? 0,
          todayRequests: todayPoint?.aiRequests ?? 0,
          uniqueActiveUsersInRange,
          totalAiRequests,
          totalPromptTokens,
          totalCompletionTokens,
          totalTokens,
          avgTokensPerRequest:
            totalAiRequests > 0 ? Math.round(totalTokens / totalAiRequests) : 0,
          peakActiveUsersDay,
          peakTokensDay,
          byFeature,
        },
      });

      // Persist deltas to Firestore usageDaily/{dateKey} only when server has newer counts
      if (managerUid && /^[a-zA-Z0-9_-]{1,128}$/.test(managerUid)) {
        const batch = writeBatch(db);
        let pendingWrites = 0;

        for (const p of mergedSeries) {
          if (p.activeUsers === 0 && p.totalTokens === 0 && p.aiRequests === 0) continue;
          const existing = firestoreMap.get(p.date);
          const changed =
            !existing ||
            existing.activeUsers !== p.activeUsers ||
            existing.totalTokens !== p.totalTokens ||
            existing.aiRequests !== p.aiRequests ||
            existing.promptTokens !== p.promptTokens ||
            existing.completionTokens !== p.completionTokens;

          if (!changed) continue;
          const docRef = doc(db, 'usageDaily', p.date);
          batch.set(docRef, {
            date: p.date,
            activeUsers: p.activeUsers,
            aiRequests: p.aiRequests,
            promptTokens: p.promptTokens,
            completionTokens: p.completionTokens,
            totalTokens: p.totalTokens,
            chatTokens: p.byFeature.chat,
            voiceTokens: p.byFeature.voice,
            photoTokens: p.byFeature.photo,
            codeTokens: p.byFeature.code,
            memoryTokens: p.byFeature.memory,
            updatedByUid: managerUid,
            createdAt: existing?.createdAt ?? serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          pendingWrites += 1;
        }

        if (pendingWrites > 0) {
          await batch
            .commit()
            .then(() => {
              trackFirestoreQuotaOp('usageDaily', 'write', pendingWrites);
            })
            .catch(() => {
              // Non-blocking sync to Firestore
            });
        }
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Errore durante il caricamento delle statistiche di utilizzo.'
      );
    } finally {
      setLoading(false);
    }
  }, [accountLoginsByDate, managerUid, rangeDays]);

  useEffect(() => {
    void loadUsageStats();
  }, [loadUsageStats, refreshSignal]);

  const series = statsData?.series ?? [];
  const hasAnyActivity = useMemo(
    () => series.some((d) => d.activeUsers > 0 || d.totalTokens > 0 || d.aiRequests > 0),
    [series]
  );

  const maxActiveUsers = useMemo(() => {
    const peak = series.reduce((max, item) => Math.max(max, item.activeUsers), 0);
    return Math.max(peak, 4);
  }, [series]);

  const maxTokens = useMemo(() => {
    const peak = series.reduce((max, item) => Math.max(max, item.totalTokens), 0);
    return Math.max(peak, 100);
  }, [series]);

  const activePoint = useMemo(() => {
    if (series.length === 0) return null;
    if (hoveredDate) {
      const match = series.find((d) => d.date === hoveredDate);
      if (match) return match;
    }
    return series[series.length - 1];
  }, [hoveredDate, series]);

  const topFeatureEntries = useMemo(() => {
    if (!statsData) return [];
    const total = Math.max(statsData.summary.totalTokens, 1);
    return (Object.keys(FEATURE_LABELS) as NovaUsageFeature[])
      .map((key) => ({
        key,
        label: FEATURE_LABELS[key],
        tokens: statsData.summary.byFeature[key] || 0,
        sharePct: Math.round(((statsData.summary.byFeature[key] || 0) / total) * 100),
      }))
      .sort((a, b) => b.tokens - a.tokens);
  }, [statsData]);

  // SVG chart geometry (scales crisply at any desktop or mobile viewport)
  const chartWidth = 840;
  const chartHeight = 252;
  const padLeft = 44;
  const padRight = 54;
  const padTop = 18;
  const padBottom = 34;
  const plotWidth = chartWidth - padLeft - padRight;
  const plotHeight = chartHeight - padTop - padBottom;
  const groupCount = Math.max(series.length, 1);
  const slotWidth = plotWidth / groupCount;

  const labelStep = rangeDays === 30 ? 5 : rangeDays === 14 ? 2 : 1;

  return (
    <section
      aria-label="Usage Statistics"
      className="rounded-2xl border border-white/10 bg-[#121826] p-5 sm:p-6 space-y-5"
    >
      {/* Header Row */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#4F6DF5]/15 text-[#8CA4FF]">
            <BarChart3 className="h-5 w-5" />
          </span>
          <div>
            <h2 className="text-base sm:text-lg font-semibold text-[#EDF1FA]">
              Statistiche di Utilizzo · Usage Statistics
            </h2>
            <p className="mt-0.5 text-xs text-[#9BAAC4]">
              Utenti attivi giornalieri e consumo reale dei token AI negli ultimi {rangeDays} giorni.
            </p>
          </div>
        </div>

        {/* Interactive Controls (Segmented buttons + Refresh) */}
        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Metrica grafico"
            className="inline-flex items-center gap-1 rounded-xl border border-white/10 bg-[#0E1420] p-1"
          >
            <button
              type="button"
              onClick={() => setMetricMode('both')}
              className={`min-h-[34px] rounded-lg px-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                metricMode === 'both'
                  ? 'bg-[#4F6DF5] text-white'
                  : 'text-[#9BAAC4] hover:text-white'
              }`}
            >
              Entrambi
            </button>
            <button
              type="button"
              onClick={() => setMetricMode('users')}
              className={`min-h-[34px] rounded-lg px-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                metricMode === 'users'
                  ? 'bg-emerald-600 text-white'
                  : 'text-[#9BAAC4] hover:text-white'
              }`}
            >
              Utenti Attivi
            </button>
            <button
              type="button"
              onClick={() => setMetricMode('tokens')}
              className={`min-h-[34px] rounded-lg px-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                metricMode === 'tokens'
                  ? 'bg-[#4F6DF5] text-white'
                  : 'text-[#9BAAC4] hover:text-white'
              }`}
            >
              Token AI
            </button>
          </div>

          <div
            role="group"
            aria-label="Intervallo giorni"
            className="inline-flex items-center gap-1 rounded-xl border border-white/10 bg-[#0E1420] p-1"
          >
            {([7, 14, 30] as RangeDays[]).map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => setRangeDays(d)}
                className={`min-h-[34px] rounded-lg px-2.5 text-xs font-medium tabular-nums transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  rangeDays === d
                    ? 'bg-[#1E2942] text-white border border-white/15'
                    : 'text-[#9BAAC4] hover:text-white'
                }`}
              >
                {d}g
              </button>
            ))}
          </div>

          <button
            type="button"
            disabled={loading}
            onClick={() => void loadUsageStats()}
            className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-white/12 bg-[#0E1420] px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:bg-[#161E31] hover:text-white disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Aggiorna</span>
          </button>
        </div>
      </div>

      {/* Loading State */}
      {loading && !statsData && (
        <div className="space-y-4">
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {[0, 1, 2, 3].map((i) => (
              <div
                key={i}
                className="h-20 rounded-xl border border-white/8 bg-[#0E1420] animate-pulse"
              />
            ))}
          </div>
          <div className="h-64 rounded-xl border border-white/8 bg-[#0E1420] animate-pulse" />
        </div>
      )}

      {/* Error State */}
      {errorMsg && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-rose-500/40 bg-rose-950/25 px-4 py-3 text-xs text-rose-100">
          <div className="flex items-start gap-2.5">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
            <span>{errorMsg}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadUsageStats()}
            className="min-h-[36px] rounded-lg border border-rose-400/40 bg-rose-950/40 px-3 py-1 text-xs font-semibold text-rose-100 hover:bg-rose-900/50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Riprova
          </button>
        </div>
      )}

      {/* Populated / Empty Data View */}
      {statsData && (
        <>
          {/* 4-Column KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="rounded-xl border border-white/8 bg-[#0E1420] p-3.5">
              <div className="flex items-center justify-between gap-2 text-xs text-[#9BAAC4]">
                <span>Utenti attivi oggi</span>
                <Users className="h-3.5 w-3.5 text-emerald-400" />
              </div>
              <p className="mt-1.5 font-display text-2xl font-semibold text-[#EDF1FA] tabular-nums">
                {formatFullNumber(statsData.summary.todayActiveUsers)}
              </p>
              <p className="mt-1 text-[11px] text-[#9BAAC4] tabular-nums">
                {formatFullNumber(statsData.summary.uniqueActiveUsersInRange)} unici in {rangeDays}g
              </p>
            </div>

            <div className="rounded-xl border border-white/8 bg-[#0E1420] p-3.5">
              <div className="flex items-center justify-between gap-2 text-xs text-[#9BAAC4]">
                <span>Token AI ({rangeDays}g)</span>
                <Cpu className="h-3.5 w-3.5 text-[#8CA4FF]" />
              </div>
              <p className="mt-1.5 font-display text-2xl font-semibold text-[#EDF1FA] tabular-nums">
                {formatFullNumber(statsData.summary.totalTokens)}
              </p>
              <p className="mt-1 text-[11px] text-[#9BAAC4] tabular-nums">
                Oggi: {formatFullNumber(statsData.summary.todayTokens)} tok
              </p>
            </div>

            <div className="rounded-xl border border-white/8 bg-[#0E1420] p-3.5">
              <div className="flex items-center justify-between gap-2 text-xs text-[#9BAAC4]">
                <span>Richieste AI ({rangeDays}g)</span>
                <Zap className="h-3.5 w-3.5 text-amber-300" />
              </div>
              <p className="mt-1.5 font-display text-2xl font-semibold text-[#EDF1FA] tabular-nums">
                {formatFullNumber(statsData.summary.totalAiRequests)}
              </p>
              <p className="mt-1 text-[11px] text-[#9BAAC4] tabular-nums">
                Media: {formatFullNumber(statsData.summary.avgTokensPerRequest)} tok/req
              </p>
            </div>

            <div className="rounded-xl border border-white/8 bg-[#0E1420] p-3.5">
              <div className="flex items-center justify-between gap-2 text-xs text-[#9BAAC4]">
                <span>Picco giornaliero</span>
                <Activity className="h-3.5 w-3.5 text-sky-300" />
              </div>
              <p className="mt-1.5 font-display text-2xl font-semibold text-[#EDF1FA] tabular-nums">
                {statsData.summary.peakTokensDay
                  ? formatCompactNumber(statsData.summary.peakTokensDay.totalTokens)
                  : '0'}
                <span className="ml-1 text-xs font-normal text-[#9BAAC4]">tok</span>
              </p>
              <p className="mt-1 text-[11px] text-[#9BAAC4] tabular-nums">
                {statsData.summary.peakActiveUsersDay
                  ? `Max DAU: ${statsData.summary.peakActiveUsersDay.activeUsers} (${formatShortDayLabel(
                      statsData.summary.peakActiveUsersDay.date
                    )})`
                  : 'In attesa di attività'}
              </p>
            </div>
          </div>

          {/* Selected / Hovered Day Live Inspector & Legend */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-y border-white/8 py-3 text-xs">
            <div className="flex flex-wrap items-center gap-4 text-[#CBD5E1]">
              {(metricMode === 'both' || metricMode === 'users') && (
                <span className="inline-flex items-center gap-2">
                  <span className="inline-block h-2.5 w-2.5 rounded-sm bg-emerald-400" />
                  <span>Utenti attivi giornalieri (asse sx)</span>
                </span>
              )}
              {(metricMode === 'both' || metricMode === 'tokens') && (
                <span className="inline-flex items-center gap-2">
                  <span className="inline-block h-2.5 w-2.5 rounded-sm bg-[#4F6DF5]" />
                  <span>Consumo Token AI (asse dx)</span>
                </span>
              )}
            </div>

            {activePoint && (
              <div className="flex flex-wrap items-center gap-2 text-[#9BAAC4] tabular-nums">
                <span className="font-semibold text-[#EDF1FA]">
                  {formatShortDayLabel(activePoint.date)}
                </span>
                <span aria-hidden="true">·</span>
                <span className="text-emerald-300">
                  {formatFullNumber(activePoint.activeUsers)} utenti attivi
                </span>
                <span aria-hidden="true">·</span>
                <span className="text-[#8CA4FF]">
                  {formatFullNumber(activePoint.totalTokens)} token AI
                </span>
                <span aria-hidden="true">·</span>
                <span>{formatFullNumber(activePoint.aiRequests)} richieste</span>
              </div>
            )}
          </div>

          {/* Bar Chart Canvas */}
          <div className="relative w-full overflow-x-auto">
            <svg
              viewBox={`0 0 ${chartWidth} ${chartHeight}`}
              role="img"
              aria-label="Grafico a barre di utenti attivi giornalieri e consumo token AI"
              className="w-full min-w-[560px] h-auto select-none"
              onMouseLeave={() => setHoveredDate(null)}
            >
              {/* Horizontal Gridlines & Dual Axis Labels */}
              {[0, 0.33, 0.66, 1].map((ratio, idx) => {
                const y = padTop + plotHeight * (1 - ratio);
                const userTick = Math.round(maxActiveUsers * ratio);
                const tokenTick = Math.round(maxTokens * ratio);

                return (
                  <g key={idx}>
                    <line
                      x1={padLeft}
                      y1={y}
                      x2={chartWidth - padRight}
                      y2={y}
                      stroke="rgba(255,255,255,0.08)"
                      strokeDasharray={ratio === 0 ? undefined : '3 3'}
                    />
                    {(metricMode === 'both' || metricMode === 'users') && (
                      <text
                        x={padLeft - 8}
                        y={y + 4}
                        textAnchor="end"
                        fill="#34D399"
                        fontSize="10"
                        fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                      >
                        {formatCompactNumber(userTick)}
                      </text>
                    )}
                    {(metricMode === 'both' || metricMode === 'tokens') && (
                      <text
                        x={chartWidth - padRight + 8}
                        y={y + 4}
                        textAnchor="start"
                        fill="#8CA4FF"
                        fontSize="10"
                        fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
                      >
                        {formatCompactNumber(tokenTick)}
                      </text>
                    )}
                  </g>
                );
              })}

              {/* Daily Grouped Bars */}
              {series.map((point, idx) => {
                const slotX = padLeft + idx * slotWidth;
                const centerX = slotX + slotWidth / 2;
                const isSelected = activePoint?.date === point.date;

                const userRatio = maxActiveUsers > 0 ? point.activeUsers / maxActiveUsers : 0;
                const tokenRatio = maxTokens > 0 ? point.totalTokens / maxTokens : 0;

                const userBarHeight =
                  point.activeUsers > 0 ? Math.max(4, userRatio * plotHeight) : 0;
                const tokenBarHeight =
                  point.totalTokens > 0 ? Math.max(4, tokenRatio * plotHeight) : 0;

                const maxSingleBarWidth = rangeDays === 30 ? 9 : rangeDays === 14 ? 16 : 26;
                const barWidth =
                  metricMode === 'both'
                    ? Math.min(maxSingleBarWidth, Math.max(4, slotWidth * 0.32))
                    : Math.min(maxSingleBarWidth * 1.4, Math.max(8, slotWidth * 0.5));
                const gapBetweenBars = metricMode === 'both' ? Math.max(2, barWidth * 0.25) : 0;

                const userBarX =
                  metricMode === 'both'
                    ? centerX - barWidth - gapBetweenBars / 2
                    : centerX - barWidth / 2;
                const tokenBarX =
                  metricMode === 'both'
                    ? centerX + gapBetweenBars / 2
                    : centerX - barWidth / 2;

                const showXLabel = idx % labelStep === 0 || idx === series.length - 1;

                return (
                  <g
                    key={point.date}
                    tabIndex={0}
                    role="button"
                    aria-label={`${point.date}: ${point.activeUsers} utenti attivi, ${point.totalTokens} token AI`}
                    className="cursor-pointer focus:outline-none"
                    onMouseEnter={() => setHoveredDate(point.date)}
                    onFocus={() => setHoveredDate(point.date)}
                    onClick={() => setHoveredDate(point.date)}
                  >
                    {/* Hover column backdrop */}
                    <rect
                      x={slotX + 1}
                      y={padTop}
                      width={Math.max(slotWidth - 2, 4)}
                      height={plotHeight}
                      rx={4}
                      fill={isSelected ? 'rgba(79,109,245,0.10)' : 'transparent'}
                    />

                    {/* Active Users Bar */}
                    {(metricMode === 'both' || metricMode === 'users') && userBarHeight > 0 && (
                      <rect
                        x={userBarX}
                        y={padTop + plotHeight - userBarHeight}
                        width={barWidth}
                        height={userBarHeight}
                        rx={3}
                        fill={isSelected ? '#34D399' : '#10B981'}
                      />
                    )}

                    {/* AI Tokens Bar */}
                    {(metricMode === 'both' || metricMode === 'tokens') && tokenBarHeight > 0 && (
                      <rect
                        x={tokenBarX}
                        y={padTop + plotHeight - tokenBarHeight}
                        width={barWidth}
                        height={tokenBarHeight}
                        rx={3}
                        fill={isSelected ? '#8CA4FF' : '#4F6DF5'}
                      />
                    )}

                    {/* X-Axis Date Label */}
                    {showXLabel && (
                      <text
                        x={centerX}
                        y={chartHeight - 10}
                        textAnchor="middle"
                        fill={isSelected ? '#EDF1FA' : '#9BAAC4'}
                        fontSize="10"
                        fontWeight={isSelected ? 600 : 400}
                      >
                        {formatShortDayLabel(point.date)}
                      </text>
                    )}
                  </g>
                );
              })}
            </svg>
          </div>

          {/* Empty State Helper Banner when no recorded data yet */}
          {!hasAnyActivity && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-white/8 bg-[#0E1420] px-4 py-3 text-xs text-[#9BAAC4]">
              <span>
                Nessun consumo token AI o attività utente ancora registrati in questo intervallo. I dati appariranno automaticamente non appena vengono inviati messaggi, richieste vocali, analisi foto o codice.
              </span>
              <button
                type="button"
                onClick={() => void loadUsageStats()}
                className="min-h-[36px] rounded-lg border border-white/12 bg-[#161E31] px-3 py-1.5 text-xs font-medium text-[#EDF1FA] hover:bg-[#1E2942] whitespace-nowrap shrink-0 cursor-pointer"
              >
                Verifica aggiornamenti
              </button>
            </div>
          )}

          {/* Breakdown by AI Feature & Toggleable Daily Table */}
          <div className="space-y-3 pt-1">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[#9BAAC4] tabular-nums">
                <span className="font-medium text-[#CBD5E1]">Distribuzione token per funzione:</span>
                {topFeatureEntries.map((item) => (
                  <span key={item.key}>
                    {item.label}:{' '}
                    <strong className="font-semibold text-[#EDF1FA]">
                      {formatFullNumber(item.tokens)}
                    </strong>{' '}
                    ({item.sharePct}%)
                  </span>
                ))}
              </div>

              <button
                type="button"
                onClick={() => setShowDailyTable((v) => !v)}
                className="min-h-[34px] rounded-lg border border-white/10 bg-[#0E1420] px-3 py-1 text-xs font-medium text-[#CBD5E1] hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
              >
                {showDailyTable ? 'Nascondi dettaglio giornaliero' : 'Mostra dettaglio giornaliero'}
              </button>
            </div>

            {statsData.summary.byModel.length > 0 && (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[#9BAAC4] tabular-nums">
                <span className="text-[#CBD5E1]">Modelli AI utilizzati:</span>
                {statsData.summary.byModel.map((m) => (
                  <span key={m.model} className="font-mono">
                    {m.model}: {formatFullNumber(m.tokens)} tok
                  </span>
                ))}
              </div>
            )}

            {showDailyTable && (
              <div className="overflow-x-auto rounded-xl border border-white/8 bg-[#0E1420]">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-white/8 text-[#9BAAC4]">
                      <th className="px-3.5 py-2.5 font-medium">Data</th>
                      <th className="px-3.5 py-2.5 text-right font-medium">Utenti Attivi</th>
                      <th className="px-3.5 py-2.5 text-right font-medium">Richieste AI</th>
                      <th className="px-3.5 py-2.5 text-right font-medium">Token Input</th>
                      <th className="px-3.5 py-2.5 text-right font-medium">Token Output</th>
                      <th className="px-3.5 py-2.5 text-right font-medium">Totale Token</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/6 tabular-nums">
                    {[...series].reverse().map((row) => (
                      <tr key={row.date} className="hover:bg-white/[0.02]">
                        <td className="px-3.5 py-2 text-[#EDF1FA]">
                          {formatShortDayLabel(row.date)} ·{' '}
                          <span className="font-mono text-[11px] text-[#9BAAC4]">{row.date}</span>
                        </td>
                        <td className="px-3.5 py-2 text-right font-mono text-emerald-300">
                          {formatFullNumber(row.activeUsers)}
                        </td>
                        <td className="px-3.5 py-2 text-right font-mono text-[#CBD5E1]">
                          {formatFullNumber(row.aiRequests)}
                        </td>
                        <td className="px-3.5 py-2 text-right font-mono text-[#9BAAC4]">
                          {formatFullNumber(row.promptTokens)}
                        </td>
                        <td className="px-3.5 py-2 text-right font-mono text-[#9BAAC4]">
                          {formatFullNumber(row.completionTokens)}
                        </td>
                        <td className="px-3.5 py-2 text-right font-mono font-semibold text-[#8CA4FF]">
                          {formatFullNumber(row.totalTokens)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </section>
  );
};
