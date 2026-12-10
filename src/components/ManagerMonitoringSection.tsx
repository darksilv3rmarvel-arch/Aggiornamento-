import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertCircle,
  Clock,
  Database,
  RefreshCw,
  Server,
  ShieldAlert,
} from 'lucide-react';
import type {
  NovaApiEndpointGroup,
  NovaFirestoreCollectionKey,
  NovaManagerActivityEvent,
  NovaManagerMonitoringPayload,
} from '../types/nova';
import { authorizedFetch } from '../utils/authFetch';
import { apiUrl } from '../utils/platform';
import {
  QuotaUtilizationBars,
  StackedVerticalBarChart,
  TrendAreaSparkChart,
  type ChartSeriesSegment,
  type StackedBarDatum,
} from './charts/NovaCharts';

type RangeDays = 7 | 14 | 30;
type ChartFocus = 'api' | 'firebase';
type ActivityFilter = 'all' | 'ai' | 'auth' | 'firebase' | 'admin' | 'api';

interface ManagerMonitoringSectionProps {
  refreshSignal?: number;
}

const ENDPOINT_GROUP_LABELS: Record<NovaApiEndpointGroup, string> = {
  ai: 'AI (Chat, Foto, Code)',
  auth: 'Autenticazione & Sessioni',
  admin: 'Admin Manager',
  releases: 'Release APK & Slot',
  github: 'Integrazione GitHub',
  telemetry: 'Telemetria Quote',
  health: 'Stato Server',
};

const FIRESTORE_COLLECTION_LABELS: Record<NovaFirestoreCollectionKey, string> = {
  users: 'Dati Utenti (/users)',
  userAccounts: 'Directory Account',
  usageDaily: 'Statistiche Giornaliere',
  appConfig: 'Configurazione Globale',
  accountInvites: 'Inviti Account',
  admins: 'Allowlist Manager',
  appMeta: 'Release Approvate',
  adminMeta: 'Staging Build APK',
};

const ACTIVITY_CATEGORY_LABELS: Record<NovaManagerActivityEvent['category'], string> = {
  ai: 'AI',
  auth: 'Auth',
  firebase: 'Firebase',
  admin: 'Manager',
  api: 'API',
};

function formatShortDay(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  if (!y || !m || !d) return dateKey;
  const dt = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
  return dt.toLocaleDateString('it-IT', {
    day: '2-digit',
    month: 'short',
    timeZone: 'UTC',
  });
}

function formatTimeIt(isoStr: string): string {
  const dt = new Date(isoStr);
  if (Number.isNaN(dt.getTime())) return isoStr;
  return dt.toLocaleString('it-IT', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

const API_BAR_SEGMENTS: ChartSeriesSegment[] = [
  { key: 'okCalls', label: 'Chiamate 2xx/3xx', color: '#4F6DF5', activeColor: '#8CA4FF' },
  { key: 'errCalls', label: 'Errori 4xx/5xx', color: '#F43F5E', activeColor: '#FB7185' },
];

const FIREBASE_BAR_SEGMENTS: ChartSeriesSegment[] = [
  { key: 'reads', label: 'Letture Firestore', color: '#10B981', activeColor: '#34D399' },
  { key: 'writes', label: 'Scritture Firestore', color: '#F59E0B', activeColor: '#FBBF24' },
  { key: 'deletes', label: 'Eliminazioni', color: '#F43F5E', activeColor: '#FB7185' },
];

export const ManagerMonitoringSection: React.FC<ManagerMonitoringSectionProps> = ({
  refreshSignal = 0,
}) => {
  const [rangeDays, setRangeDays] = useState<RangeDays>(14);
  const [chartFocus, setChartFocus] = useState<ChartFocus>('api');
  const [activityFilter, setActivityFilter] = useState<ActivityFilter>('all');
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [data, setData] = useState<NovaManagerMonitoringPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadMonitoring = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const resp = await authorizedFetch(apiUrl(`/api/admin/monitoring?days=${rangeDays}`), {
        cache: 'no-store',
      });
      if (!resp.ok) {
        const errBody = (await resp.json().catch(() => ({}))) as { error?: string };
        throw new Error(errBody.error || `Impossibile caricare il monitoraggio (${resp.status}).`);
      }
      const payload = (await resp.json()) as NovaManagerMonitoringPayload;
      setData(payload);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Errore durante il caricamento dei dati di monitoraggio.'
      );
    } finally {
      setLoading(false);
    }
  }, [rangeDays]);

  useEffect(() => {
    void loadMonitoring();
  }, [loadMonitoring, refreshSignal]);

  const series = data?.series ?? [];
  const labelStep = rangeDays === 30 ? 5 : rangeDays === 14 ? 2 : 1;

  const activeDay = useMemo(() => {
    if (series.length === 0) return null;
    if (selectedDate) {
      const match = series.find((d) => d.date === selectedDate);
      if (match) return match;
    }
    return series[series.length - 1];
  }, [selectedDate, series]);

  const barData = useMemo<StackedBarDatum[]>(() => {
    return series.map((p): StackedBarDatum => {
      if (chartFocus === 'api') {
        const errCalls = p.apiErrors4xx + p.apiErrors5xx;
        const okCalls = Math.max(0, p.apiCalls - errCalls);
        return {
          id: p.date,
          label: formatShortDay(p.date),
          values: { okCalls, errCalls },
          ariaSummary: `${p.date}: ${p.apiCalls} chiamate API totali (${errCalls} errori)`,
        };
      }
      return {
        id: p.date,
        label: formatShortDay(p.date),
        values: {
          reads: p.firebaseReads,
          writes: p.firebaseWrites,
          deletes: p.firebaseDeletes,
        },
        ariaSummary: `${p.date}: ${p.firebaseReads} letture, ${p.firebaseWrites} scritture, ${p.firebaseDeletes} eliminazioni`,
      };
    });
  }, [chartFocus, series]);

  const trendData = useMemo(() => {
    return series.map((p) => ({
      id: p.date,
      label: formatShortDay(p.date),
      value: chartFocus === 'api' ? p.avgLatencyMs : p.activeUsers,
    }));
  }, [chartFocus, series]);

  const endpointBreakdown = useMemo(() => {
    if (!data) return [];
    const total = Math.max(
      1,
      Object.values(data.summary.byEndpointGroup).reduce((a, b) => a + b, 0)
    );
    return (Object.keys(ENDPOINT_GROUP_LABELS) as NovaApiEndpointGroup[])
      .map((key) => ({
        key,
        label: ENDPOINT_GROUP_LABELS[key],
        count: data.summary.byEndpointGroup[key] || 0,
        pct: Math.round(((data.summary.byEndpointGroup[key] || 0) / total) * 100),
      }))
      .sort((a, b) => b.count - a.count);
  }, [data]);

  const collectionBreakdown = useMemo(() => {
    if (!data) return [];
    const total = Math.max(
      1,
      Object.values(data.summary.byFirestoreCollection).reduce((a, b) => a + b, 0)
    );
    return (Object.keys(FIRESTORE_COLLECTION_LABELS) as NovaFirestoreCollectionKey[])
      .map((key) => ({
        key,
        label: FIRESTORE_COLLECTION_LABELS[key],
        count: data.summary.byFirestoreCollection[key] || 0,
        pct: Math.round(((data.summary.byFirestoreCollection[key] || 0) / total) * 100),
      }))
      .sort((a, b) => b.count - a.count);
  }, [data]);

  const filteredActivities = useMemo(() => {
    const items = data?.recentActivities ?? [];
    if (activityFilter === 'all') return items;
    return items.filter((evt) => evt.category === activityFilter);
  }, [activityFilter, data?.recentActivities]);

  const todayQuotaItems = useMemo(() => {
    if (!data) return [];
    const readsToday = data.summary.todayFirebaseReads;
    const writesToday = data.summary.todayFirebaseWrites;
    const deletesToday = data.summary.todayFirebaseDeletes;
    return [
      {
        key: 'reads',
        label: 'Letture Firestore giornaliere',
        used: readsToday,
        limit: data.sparkDailyLimits.reads,
        sublabel: `Totale ${rangeDays}g: ${data.summary.totalFirebaseReadsInRange.toLocaleString('it-IT')} letture · Piano Spark gratuito`,
      },
      {
        key: 'writes',
        label: 'Scritture Firestore giornaliere',
        used: writesToday,
        limit: data.sparkDailyLimits.writes,
        sublabel: `Totale ${rangeDays}g: ${data.summary.totalFirebaseWritesInRange.toLocaleString('it-IT')} scritture · Piano Spark gratuito`,
      },
      {
        key: 'deletes',
        label: 'Eliminazioni Firestore giornaliere',
        used: deletesToday,
        limit: data.sparkDailyLimits.deletes,
        sublabel: `Totale ${rangeDays}g: ${data.summary.totalFirebaseDeletesInRange.toLocaleString('it-IT')} eliminazioni · Piano Spark gratuito`,
      },
    ];
  }, [data, rangeDays]);

  const todayErrorRate = useMemo(() => {
    if (!data || data.summary.totalApiCallsInRange === 0) return '0.0';
    return (
      (data.summary.totalApiErrorsInRange / data.summary.totalApiCallsInRange) *
      100
    ).toFixed(1);
  }, [data]);

  return (
    <section
      aria-label="Monitoraggio Attività, Chiamate API e Quote Firebase"
      className="rounded-2xl border border-white/10 bg-[#121826] p-5 sm:p-6 space-y-5"
    >
      {/* Header Row */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="flex items-start gap-3">
          <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-300">
            <Server className="h-5 w-5" />
          </span>
          <div>
            <h2 className="text-base sm:text-lg font-semibold text-[#EDF1FA]">
              Monitoraggio Attività Utenti, API & Quote Firebase
            </h2>
            <p className="mt-0.5 text-xs text-[#9BAAC4]">
              Telemetria reale su chiamate HTTP API, latenza, operazioni utenti e consumo delle quote Firestore.
            </p>
          </div>
        </div>

        {/* Controls */}
        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Focus grafico principale"
            className="inline-flex items-center gap-1 rounded-xl border border-white/10 bg-[#0E1420] p-1"
          >
            <button
              type="button"
              onClick={() => setChartFocus('api')}
              className={`min-h-[34px] rounded-lg px-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                chartFocus === 'api'
                  ? 'bg-[#4F6DF5] text-white'
                  : 'text-[#9BAAC4] hover:text-white'
              }`}
            >
              Chiamate API
            </button>
            <button
              type="button"
              onClick={() => setChartFocus('firebase')}
              className={`min-h-[34px] rounded-lg px-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                chartFocus === 'firebase'
                  ? 'bg-emerald-600 text-white'
                  : 'text-[#9BAAC4] hover:text-white'
              }`}
            >
              Quote Firebase
            </button>
          </div>

          <div
            role="group"
            aria-label="Finestra temporale monitoraggio"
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
            onClick={() => void loadMonitoring()}
            className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-white/12 bg-[#0E1420] px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:bg-[#161E31] hover:text-white disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Aggiorna</span>
          </button>
        </div>
      </div>

      {/* Loading Skeleton */}
      {loading && !data && (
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
            onClick={() => void loadMonitoring()}
            className="min-h-[36px] rounded-lg border border-rose-400/40 bg-rose-950/40 px-3 py-1 text-xs font-semibold text-rose-100 hover:bg-rose-900/50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Riprova
          </button>
        </div>
      )}

      {data && (
        <>
          {/* 4-Card KPI Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="rounded-xl border border-white/8 bg-[#0E1420] p-3.5">
              <div className="flex items-center justify-between gap-2 text-xs text-[#9BAAC4]">
                <span>Chiamate API ({rangeDays}g)</span>
                <Activity className="h-3.5 w-3.5 text-[#8CA4FF]" />
              </div>
              <p className="mt-1.5 font-display text-2xl font-semibold text-[#EDF1FA] tabular-nums">
                {data.summary.totalApiCallsInRange.toLocaleString('it-IT')}
              </p>
              <p className="mt-1 text-[11px] text-[#9BAAC4] tabular-nums">
                Oggi: {data.summary.todayApiCalls.toLocaleString('it-IT')} req
              </p>
            </div>

            <div className="rounded-xl border border-white/8 bg-[#0E1420] p-3.5">
              <div className="flex items-center justify-between gap-2 text-xs text-[#9BAAC4]">
                <span>Latenza Media API</span>
                <Clock className="h-3.5 w-3.5 text-sky-300" />
              </div>
              <p className="mt-1.5 font-display text-2xl font-semibold text-[#EDF1FA] tabular-nums">
                {data.summary.avgLatencyMsInRange.toLocaleString('it-IT')}
                <span className="ml-1 text-xs font-normal text-[#9BAAC4]">ms</span>
              </p>
              <p className="mt-1 text-[11px] text-[#9BAAC4] tabular-nums">
                Oggi: {data.summary.todayAvgLatencyMs.toLocaleString('it-IT')} ms
              </p>
            </div>

            <div className="rounded-xl border border-white/8 bg-[#0E1420] p-3.5">
              <div className="flex items-center justify-between gap-2 text-xs text-[#9BAAC4]">
                <span>Errori HTTP (4xx/5xx)</span>
                <ShieldAlert className="h-3.5 w-3.5 text-rose-300" />
              </div>
              <p className="mt-1.5 font-display text-2xl font-semibold text-[#EDF1FA] tabular-nums">
                {data.summary.totalApiErrorsInRange.toLocaleString('it-IT')}
              </p>
              <p className="mt-1 text-[11px] text-[#9BAAC4] tabular-nums">
                Tasso errori: {todayErrorRate}%
              </p>
            </div>

            <div className="rounded-xl border border-white/8 bg-[#0E1420] p-3.5">
              <div className="flex items-center justify-between gap-2 text-xs text-[#9BAAC4]">
                <span>Operazioni Firestore (Oggi)</span>
                <Database className="h-3.5 w-3.5 text-emerald-400" />
              </div>
              <p className="mt-1.5 font-display text-2xl font-semibold text-[#EDF1FA] tabular-nums">
                {(
                  data.summary.todayFirebaseReads +
                  data.summary.todayFirebaseWrites +
                  data.summary.todayFirebaseDeletes
                ).toLocaleString('it-IT')}
              </p>
              <p className="mt-1 text-[11px] text-[#9BAAC4] tabular-nums">
                {data.summary.todayFirebaseReads}L · {data.summary.todayFirebaseWrites}S ·{' '}
                {data.summary.todayFirebaseDeletes}E
              </p>
            </div>
          </div>

          {/* Synchronized Day Inspector Strip */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 border-y border-white/8 py-3 text-xs">
            <div className="flex flex-wrap items-center gap-4 text-[#CBD5E1]">
              {(chartFocus === 'api' ? API_BAR_SEGMENTS : FIREBASE_BAR_SEGMENTS).map((seg) => (
                <span key={seg.key} className="inline-flex items-center gap-2">
                  <span
                    className="inline-block h-2.5 w-2.5 rounded-sm"
                    style={{ backgroundColor: seg.color }}
                  />
                  <span>{seg.label}</span>
                </span>
              ))}
            </div>

            {activeDay && (
              <div className="flex flex-wrap items-center gap-2 text-[#9BAAC4] tabular-nums">
                <span className="font-semibold text-[#EDF1FA]">
                  {formatShortDay(activeDay.date)}
                </span>
                <span aria-hidden="true">·</span>
                <span className="text-[#8CA4FF]">
                  {activeDay.apiCalls.toLocaleString('it-IT')} API ({activeDay.avgLatencyMs}ms)
                </span>
                <span aria-hidden="true">·</span>
                <span className="text-emerald-300">
                  {activeDay.firebaseReads.toLocaleString('it-IT')} letture /{' '}
                  {activeDay.firebaseWrites.toLocaleString('it-IT')} scritture FS
                </span>
              </div>
            )}
          </div>

          {/* Main Charts + Quota Gauges Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Left 7 cols: Stacked Daily Bar Chart + Secondary Trend Area */}
            <div className="lg:col-span-7 space-y-4">
              <div className="rounded-xl border border-white/8 bg-[#0E1420] p-4 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-[#CBD5E1]">
                    {chartFocus === 'api'
                      ? 'Volume Giornaliero Chiamate API'
                      : 'Operazioni Giornaliere Firestore (L/S/E)'}
                  </h3>
                  <span className="text-[11px] text-[#7D8DA8] tabular-nums">
                    Ultimi {rangeDays} giorni
                  </span>
                </div>
                <StackedVerticalBarChart
                  data={barData}
                  segments={chartFocus === 'api' ? API_BAR_SEGMENTS : FIREBASE_BAR_SEGMENTS}
                  selectedId={selectedDate}
                  onSelect={setSelectedDate}
                  labelStep={labelStep}
                  minScale={chartFocus === 'api' ? 10 : 8}
                  ariaLabel={
                    chartFocus === 'api'
                      ? 'Grafico a barre delle chiamate API giornaliere'
                      : 'Grafico a barre delle operazioni Firebase Firestore giornaliere'
                  }
                />
              </div>

              <div className="rounded-xl border border-white/8 bg-[#0E1420] p-4 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-[#CBD5E1]">
                    {chartFocus === 'api'
                      ? 'Andamento Latenza Media API (ms)'
                      : 'Andamento Utenti Attivi Giornalieri'}
                  </h3>
                  <span className="text-[11px] text-[#7D8DA8]">
                    {chartFocus === 'api' ? 'Tempo risposta server' : 'Sessioni uniche/giorno'}
                  </span>
                </div>
                <TrendAreaSparkChart
                  data={trendData}
                  selectedId={selectedDate}
                  onSelect={setSelectedDate}
                  primaryColor={chartFocus === 'api' ? '#38BDF8' : '#10B981'}
                  primaryLabel={chartFocus === 'api' ? 'Latenza media' : 'Utenti attivi'}
                  unit={chartFocus === 'api' ? 'ms' : ''}
                  labelStep={labelStep}
                  minScale={chartFocus === 'api' ? 40 : 4}
                  ariaLabel={
                    chartFocus === 'api'
                      ? 'Andamento latenza media API'
                      : 'Andamento utenti attivi giornalieri'
                  }
                />
              </div>
            </div>

            {/* Right 5 cols: Firebase Quota Gauges + Endpoint & Collection Breakdown */}
            <div className="lg:col-span-5 space-y-4">
              <div className="rounded-xl border border-white/8 bg-[#0E1420] p-4 space-y-3.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-[#CBD5E1]">
                    Consumo Quote Firebase (Oggi)
                  </h3>
                  <span className="text-[11px] font-mono text-[#7D8DA8]">Spark Free Tier</span>
                </div>
                <QuotaUtilizationBars items={todayQuotaItems} />
              </div>

              <div className="rounded-xl border border-white/8 bg-[#0E1420] p-4 space-y-3">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[#CBD5E1]">
                  Ripartizione Chiamate API ({rangeDays}g)
                </h3>
                <div className="space-y-2">
                  {endpointBreakdown.map((item) => (
                    <div key={item.key} className="space-y-1">
                      <div className="flex justify-between gap-2 text-xs">
                        <span className="text-[#CBD5E1]">{item.label}</span>
                        <span className="font-mono text-[#EDF1FA] tabular-nums">
                          {item.count.toLocaleString('it-IT')}{' '}
                          <span className="text-[#7D8DA8]">({item.pct}%)</span>
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.06]">
                        <div
                          className="h-full rounded-full bg-[#4F6DF5]"
                          style={{ width: `${item.count > 0 ? Math.max(3, item.pct) : 0}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="rounded-xl border border-white/8 bg-[#0E1420] p-4 space-y-2.5">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[#CBD5E1]">
                  Accessi per Collezione Firestore ({rangeDays}g)
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                  {collectionBreakdown.map((col) => (
                    <div
                      key={col.key}
                      className="flex items-center justify-between gap-2 rounded-lg border border-white/8 bg-[#121826] px-2.5 py-2"
                    >
                      <span className="truncate text-[#9BAAC4]" title={col.label}>
                        {col.label}
                      </span>
                      <span className="font-mono font-semibold text-[#EDF1FA] tabular-nums shrink-0">
                        {col.count.toLocaleString('it-IT')}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Real-Time User & API Activity Feed Table */}
          <div className="space-y-3 pt-1">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <h3 className="text-sm font-semibold text-[#EDF1FA]">
                Registro Attività Utenti, API & Firestore ({filteredActivities.length})
              </h3>
              <div
                role="group"
                aria-label="Filtra attività"
                className="flex flex-wrap items-center gap-1 rounded-xl border border-white/10 bg-[#0E1420] p-1"
              >
                {(['all', 'ai', 'auth', 'firebase', 'admin', 'api'] as ActivityFilter[]).map(
                  (cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setActivityFilter(cat)}
                      className={`min-h-[30px] rounded-lg px-2.5 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        activityFilter === cat
                          ? 'bg-[#1E2942] text-white'
                          : 'text-[#9BAAC4] hover:text-white'
                      }`}
                    >
                      {cat === 'all' ? 'Tutte' : ACTIVITY_CATEGORY_LABELS[cat]}
                    </button>
                  )
                )}
              </div>
            </div>

            {filteredActivities.length === 0 ? (
              <div className="rounded-xl border border-white/8 bg-[#0E1420] px-4 py-6 text-center text-xs text-[#9BAAC4]">
                Nessuna attività registrata per questa categoria. Le operazioni degli utenti e le chiamate API appariranno qui automaticamente.
              </div>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-white/8 bg-[#0E1420]">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-white/8 text-[#9BAAC4]">
                      <th className="px-3.5 py-2.5 font-medium">Data e Ora</th>
                      <th className="px-3.5 py-2.5 font-medium">Categoria</th>
                      <th className="px-3.5 py-2.5 font-medium">Account</th>
                      <th className="px-3.5 py-2.5 font-medium">Attività</th>
                      <th className="px-3.5 py-2.5 font-medium">Dettaglio / Endpoint</th>
                      <th className="px-3.5 py-2.5 text-right font-medium">Esito</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/6 tabular-nums">
                    {filteredActivities.slice(0, 25).map((evt) => {
                      const statusOk = !evt.statusCode || evt.statusCode < 400;
                      return (
                        <tr key={evt.id} className="hover:bg-white/[0.02]">
                          <td className="px-3.5 py-2 font-mono text-[11px] text-[#9BAAC4] whitespace-nowrap">
                            {formatTimeIt(evt.timestamp)}
                          </td>
                          <td className="px-3.5 py-2 whitespace-nowrap font-medium text-[#CBD5E1]">
                            {ACTIVITY_CATEGORY_LABELS[evt.category]}
                          </td>
                          <td className="px-3.5 py-2 max-w-[190px] truncate text-[#EDF1FA]">
                            {evt.email ? (
                              <span>
                                {evt.email}
                                {evt.role ? (
                                  <span className="ml-1.5 font-mono text-[10px] text-[#8CA4FF]">
                                    [{evt.role}]
                                  </span>
                                ) : null}
                              </span>
                            ) : evt.uid ? (
                              <span className="font-mono text-[11px] text-[#9BAAC4]">{evt.uid}</span>
                            ) : (
                              <span className="text-[#7D8DA8]">Richiesta pubblica</span>
                            )}
                          </td>
                          <td className="px-3.5 py-2 text-[#EDF1FA]">{evt.action}</td>
                          <td className="px-3.5 py-2 font-mono text-[11px] text-[#9BAAC4] max-w-[220px] truncate">
                            {evt.endpoint || '—'}
                          </td>
                          <td className="px-3.5 py-2 text-right font-mono whitespace-nowrap">
                            <span className={statusOk ? 'text-emerald-300' : 'text-rose-300'}>
                              {evt.statusCode ?? 200}
                            </span>
                            {typeof evt.durationMs === 'number' && (
                              <span className="ml-1.5 text-[11px] text-[#7D8DA8]">
                                {evt.durationMs}ms
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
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
