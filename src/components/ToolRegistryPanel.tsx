import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Cpu,
  Lock,
  Play,
  RefreshCw,
  ShieldAlert,
  Terminal,
  Wrench,
} from 'lucide-react';
import type { AppBuilderToolName, ToolExecutionTrace } from '../types/appBuilder';
import type { ToolExecutionOutcome } from '../services/appBuilderTools';
import {
  NOVA_TOOL_REGISTRY,
  SANDBOX_RUNTIME_ARCHITECTURES,
  TOOL_STATUS_LABELS,
  probeBuilderServiceHealth,
  type ToolRegistryCategory,
} from '../services/novaToolRegistry';
import { getBuilderApiBaseUrl } from '../utils/platform';

interface ToolRegistryPanelProps {
  toolHistory?: ToolExecutionTrace[];
  onRunWorkspaceTool?: (
    tool: AppBuilderToolName,
    args?: Record<string, unknown>
  ) => Promise<ToolExecutionOutcome>;
}

const CATEGORY_LABELS: Record<ToolRegistryCategory, string> = {
  workspace_dev: 'Workspace CREA LA MIA APP',
  local_nova: 'Memoria Locale NOVA',
  nova_backend: 'Server NOVA / Builder Service',
  external_api: 'Connettori API Esterni',
  mcp_bridge: 'Protocollo MCP',
};

export const ToolRegistryPanel: React.FC<ToolRegistryPanelProps> = ({
  toolHistory = [],
  onRunWorkspaceTool,
}) => {
  const [categoryFilter, setCategoryFilter] = useState<'all' | ToolRegistryCategory>('all');
  const [builderProbeState, setBuilderProbeState] = useState<{
    checking: boolean;
    reachable: boolean | null;
    detail: string;
  }>({
    checking: false,
    reachable: null,
    detail: 'Verifica manuale opzionale per servizio esterno builder-service.ts.',
  });
  const [quickToolOutput, setQuickToolOutput] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const base = getBuilderApiBaseUrl();
      if (!base) return;
      const res = await probeBuilderServiceHealth(base);
      if (!cancelled) {
        setBuilderProbeState({
          checking: false,
          reachable: res.reachable,
          detail: res.detail,
        });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const handleProbeBuilder = async () => {
    setBuilderProbeState((prev) => ({ ...prev, checking: true }));
    const res = await probeBuilderServiceHealth(getBuilderApiBaseUrl());
    setBuilderProbeState({
      checking: false,
      reachable: res.reachable,
      detail: res.detail,
    });
  };

  const handleQuickTool = async (tool: AppBuilderToolName, label: string) => {
    if (!onRunWorkspaceTool) return;
    const outcome = await onRunWorkspaceTool(tool, {});
    setQuickToolOutput(`${label}: ${outcome.message}`);
  };

  const filteredTools = NOVA_TOOL_REGISTRY.filter(
    (spec) => categoryFilter === 'all' || spec.category === categoryFilter
  );

  return (
    <div className="space-y-4 text-xs">
      {/* Live workspace tool actions & Builder Service probe */}
      <div className="rounded-xl border border-white/10 bg-[#0E1420] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Terminal className="h-4 w-4 text-[#8CA4FF]" />
            <h4 className="font-semibold text-[#EDF1FA]">Esecuzione Strumenti Progetto (Confinati)</h4>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {onRunWorkspaceTool && (
              <>
                <button
                  type="button"
                  onClick={() => void handleQuickTool('run_tests', 'Test statici')}
                  className="inline-flex items-center gap-1 rounded-lg bg-[#4F6DF5] px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-[#5F7BFF] cursor-pointer"
                >
                  <Play className="h-3 w-3" />
                  <span>Esegui test</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleQuickTool('get_console_errors', 'Errori console')}
                  className="inline-flex items-center gap-1 rounded-lg border border-white/12 bg-[#161E31] px-2.5 py-1.5 text-[11px] text-[#EDF1FA] hover:bg-[#1E2942] cursor-pointer"
                >
                  <Activity className="h-3 w-3 text-[#8CA4FF]" />
                  <span>Leggi console</span>
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => void handleProbeBuilder()}
              disabled={builderProbeState.checking}
              className="inline-flex items-center gap-1 rounded-lg border border-white/12 bg-[#161E31] px-2.5 py-1.5 text-[11px] text-[#CBD5E1] hover:bg-[#1E2942] cursor-pointer"
            >
              <RefreshCw className={`h-3 w-3 ${builderProbeState.checking ? 'animate-spin' : ''}`} />
              <span>Controlla Builder Node</span>
            </button>
          </div>
        </div>

        <p
          className={`text-[11px] ${
            builderProbeState.reachable === true
              ? 'text-emerald-300'
              : builderProbeState.reachable === false
                ? 'text-[#9BAAC4]'
                : 'text-[#7D8DA8]'
          }`}
        >
          {builderProbeState.detail}
        </p>

        {quickToolOutput && (
          <div className="rounded-lg border border-[#4F6DF5]/35 bg-[#152038] px-3 py-2 text-[11px] text-[#EDF1FA]">
            {quickToolOutput}
          </div>
        )}
      </div>

      {/* Recent Tool Execution Trace */}
      <div className="rounded-xl border border-white/10 bg-[#0E1420] p-4 space-y-2.5">
        <div className="flex items-center justify-between">
          <h4 className="font-semibold text-[#EDF1FA] flex items-center gap-1.5">
            <Wrench className="h-3.5 w-3.5 text-[#8CA4FF]" />
            <span>Cronologia esecuzione tool ({toolHistory.length})</span>
          </h4>
          <span className="text-[11px] text-[#7D8DA8]">Solo sul progetto attivo</span>
        </div>

        {toolHistory.length === 0 ? (
          <p className="text-[#7D8DA8]">
            Nessuna esecuzione registrata finora. Crea, modifica o compila file per tracciare ogni operazione.
          </p>
        ) : (
          <div className="max-h-44 overflow-y-auto space-y-1.5 pr-1">
            {toolHistory.slice(0, 15).map((trace) => (
              <div
                key={trace.id}
                className="flex items-start justify-between gap-2 rounded-lg border border-white/8 bg-[#121826] px-3 py-2"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono text-[11px] font-semibold text-[#8CA4FF]">
                      {trace.tool}
                    </span>
                    <span className={trace.ok ? 'text-emerald-300' : 'text-red-300'}>
                      · {trace.ok ? 'OK' : 'Errore'}
                    </span>
                    {trace.affectedFiles && trace.affectedFiles.length > 0 && (
                      <span className="truncate font-mono text-[10px] text-[#9BAAC4]">
                        · {trace.affectedFiles.join(', ')}
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 text-[11px] text-[#CBD5E1]">{trace.summary}</p>
                </div>
                <span className="shrink-0 text-[10px] text-[#7D8DA8] tabular-nums">
                  {new Date(trace.timestamp).toLocaleTimeString('it-IT', {
                    hour: '2-digit',
                    minute: '2-digit',
                    second: '2-digit',
                  })}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Tool & MCP Extensible Registry */}
      <div className="rounded-xl border border-white/10 bg-[#0E1420] p-4 space-y-3">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <div>
            <h4 className="font-semibold text-[#EDF1FA] flex items-center gap-1.5">
              <Cpu className="h-4 w-4 text-[#8CA4FF]" />
              <span>Registro Tool, API & Ponte MCP di NOVA</span>
            </h4>
            <p className="mt-0.5 text-[11px] text-[#9BAAC4]">
              Capacità reali, requisiti di autenticazione server-side, limiti e compatibilità MCP.
            </p>
          </div>
          <select
            aria-label="Filtra categoria tool"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value as 'all' | ToolRegistryCategory)}
            className="min-h-[36px] rounded-lg border border-white/12 bg-[#121826] px-2.5 py-1 text-[11px] text-[#EDF1FA] focus:border-[#4F6DF5] focus:outline-none"
          >
            <option value="all">Tutte le categorie ({NOVA_TOOL_REGISTRY.length})</option>
            {Object.entries(CATEGORY_LABELS).map(([k, label]) => (
              <option key={k} value={k}>
                {label}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-2.5">
          {filteredTools.map((spec) => {
            const isActive =
              spec.connectionStatus === 'connected_local' ||
              spec.connectionStatus === 'connected_backend';
            return (
              <div
                key={spec.id}
                className="rounded-xl border border-white/8 bg-[#121826] p-3.5 space-y-2"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px]">
                      <span className="text-[#8CA4FF] font-medium">
                        {CATEGORY_LABELS[spec.category]}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span className={isActive ? 'text-emerald-300' : 'text-amber-300'}>
                        {TOOL_STATUS_LABELS[spec.connectionStatus]}
                      </span>
                      {spec.isMcpCompatible && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-sky-300">MCP Compatibile</span>
                        </>
                      )}
                    </div>
                    <h5 className="mt-0.5 text-sm font-semibold text-[#EDF1FA]">{spec.name}</h5>
                  </div>
                  {spec.requiresUserConfirmationForMutation && (
                    <span className="inline-flex items-center gap-1 text-[11px] text-amber-200 shrink-0">
                      <Lock className="h-3 w-3" />
                      <span>Richiede conferma</span>
                    </span>
                  )}
                </div>

                <p className="text-[#AAB8CE] leading-relaxed">{spec.description}</p>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                  <div className="rounded-lg bg-[#0E1420] p-2.5 space-y-1">
                    <p className="font-semibold text-[#CBD5E1]">Funzioni esposte</p>
                    <p className="font-mono text-[#8CA4FF] break-words">
                      {spec.functions.join(', ')}
                    </p>
                    <p className="text-[#9BAAC4]">Parametri: {spec.parameters.join(' · ')}</p>
                  </div>
                  <div className="rounded-lg bg-[#0E1420] p-2.5 space-y-1">
                    <p className="font-semibold text-[#CBD5E1]">Permessi & Credenziali</p>
                    <p className="text-[#9BAAC4]">{spec.permissions}</p>
                    <p className="text-emerald-300/90">{spec.authRequirements}</p>
                  </div>
                </div>

                <div className="space-y-1 text-[11px] text-[#9BAAC4]">
                  {spec.limitations.map((lim) => (
                    <p key={lim} className="flex items-start gap-1.5 text-amber-200/90">
                      <ShieldAlert className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                      <span>{lim}</span>
                    </p>
                  ))}
                  <p className="text-[#7D8DA8]">Nota MCP: {spec.mcpNotes}</p>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Honest Runtime Comparison */}
      <div className="rounded-xl border border-white/10 bg-[#0E1420] p-4 space-y-2.5">
        <h4 className="font-semibold text-[#EDF1FA]">
          Confronto Architetture Sandbox Runtime (Valutazione Tecnica)
        </h4>
        <div className="space-y-2">
          {SANDBOX_RUNTIME_ARCHITECTURES.map((rt) => (
            <div
              key={rt.runtimeName}
              className="rounded-lg border border-white/8 bg-[#121826] p-3 space-y-1"
            >
              <div className="flex items-center justify-between gap-2">
                <p className="font-semibold text-[#EDF1FA]">{rt.runtimeName}</p>
                {rt.status === 'active' ? (
                  <span className="inline-flex items-center gap-1 text-[11px] text-emerald-300 shrink-0">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>In uso</span>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-[11px] text-amber-300 shrink-0">
                    <AlertTriangle className="h-3.5 w-3.5" />
                    <span>{rt.status === 'optional_backend' ? 'Opzionale' : 'Valutata'}</span>
                  </span>
                )}
              </div>
              <p className="text-[11px] text-[#AAB8CE]">{rt.pros}</p>
              <p className="text-[11px] text-[#7D8DA8]">Vincoli: {rt.constraints}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
