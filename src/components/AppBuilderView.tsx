import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Archive,
  BookOpen,
  CheckCircle2,
  Code2,
  Cpu,
  Download,
  Edit3,
  Eye,
  FileCode2,
  FilePlus2,
  FolderOpen,
  History,
  Layers,
  Loader2,
  Lock,
  Maximize2,
  Minimize2,
  MessageSquare,
  Monitor,
  Play,
  Plus,
  RotateCcw,
  Save,
  Search,
  Send,
  Smartphone,
  Square,
  Terminal,
  Trash2,
  Wrench,
  X,
} from 'lucide-react';
import type {
  AppBuildResult,
  AppBuilderToolName,
  AppProjectMeta,
  AppProjectRecord,
  BuildPipelineStep,
  KnowledgeVerificationStatus,
  SandboxConsoleEntry,
  TechnicalKnowledgeCategory,
  TechnicalKnowledgeEntry,
} from '../types/appBuilder';
import type { ProjectSearchMatch, ToolExecutionOutcome } from '../services/appBuilderTools';
import { TechnicalKnowledgePanel } from './TechnicalKnowledgePanel';
import { ToolRegistryPanel } from './ToolRegistryPanel';

interface AppBuilderViewProps {
  isManager?: boolean;
  loaded: boolean;
  projects: AppProjectMeta[];
  activeProject: AppProjectRecord;
  selectedFilePath: string;
  onSelectFile: (path: string) => void;
  pipelineSteps: BuildPipelineStep[];
  isBuilding: boolean;
  builderError: string | null;
  sandboxHtml: string;
  previewActive?: boolean;
  previewNonce: number;
  consoleLogs: SandboxConsoleEntry[];
  runtimeErrors: string[];
  previewReadyDomBytes: number | null;
  lastHighlightedKnowledgeIds: string[];
  knowledgeEntries: TechnicalKnowledgeEntry[];
  knowledgeLoaded: boolean;
  onAddKnowledgeEntry: (input: {
    title: string;
    category: TechnicalKnowledgeCategory;
    purpose: string;
    usageGuide: string;
    localAutonomousAlternative?: string;
    examples?: string;
    verificationStatus?: KnowledgeVerificationStatus;
  }) => Promise<unknown>;
  onUpdateKnowledgeEntry: (
    id: string,
    patch: Partial<Omit<TechnicalKnowledgeEntry, 'id' | 'createdAt' | 'version'>>
  ) => Promise<void>;
  onDeleteKnowledgeEntry: (id: string) => Promise<void>;
  onCreateProject: (opts?: { name?: string; description?: string }) => Promise<unknown>;
  onSelectProject: (id: string) => Promise<void>;
  onDeleteProject: (id: string) => Promise<void>;
  onUpdateFile: (path: string, content: string) => Promise<void>;
  onCreateFile: (path: string) => Promise<void>;
  onRenameFile?: (oldPath: string, newPath: string) => Promise<ToolExecutionOutcome>;
  onDeleteFile: (path: string) => Promise<void>;
  onSearchInProject?: (query: string) => ProjectSearchMatch[];
  onRunWorkspaceTool?: (
    tool: AppBuilderToolName,
    args?: Record<string, unknown>
  ) => Promise<ToolExecutionOutcome>;
  onCompileAndRun: () => Promise<AppBuildResult>;
  onStartPreview?: () => Promise<ToolExecutionOutcome>;
  onStopPreview?: () => Promise<ToolExecutionOutcome>;
  onSaveVersion: (label?: string) => Promise<void>;
  onRestoreVersion: (versionId: string) => Promise<void>;
  onApplyOfflineTemplate: (kind: 'tasks' | 'expenses' | 'crm') => Promise<void>;
  onSendPrompt: (prompt: string) => Promise<void>;
  onExportZip: () => Promise<string>;
  onSetViewport: (viewport: 'mobile' | 'desktop') => Promise<void>;
  onRerunPreview: () => void;
  onAskCentralBrain: (prompt: string) => void;
}

type WorkspaceTab = 'preview' | 'code' | 'diagnostics' | 'versions' | 'tools' | 'knowledge';

export const AppBuilderView: React.FC<AppBuilderViewProps> = ({
  isManager = false,
  loaded,
  projects,
  activeProject,
  selectedFilePath,
  onSelectFile,
  pipelineSteps,
  isBuilding,
  builderError,
  sandboxHtml,
  previewActive = true,
  previewNonce,
  consoleLogs,
  runtimeErrors,
  previewReadyDomBytes,
  lastHighlightedKnowledgeIds,
  knowledgeEntries,
  knowledgeLoaded,
  onAddKnowledgeEntry,
  onUpdateKnowledgeEntry,
  onDeleteKnowledgeEntry,
  onCreateProject,
  onSelectProject,
  onDeleteProject,
  onUpdateFile,
  onCreateFile,
  onRenameFile,
  onDeleteFile,
  onSearchInProject,
  onRunWorkspaceTool,
  onCompileAndRun,
  onStartPreview,
  onStopPreview,
  onSaveVersion,
  onRestoreVersion,
  onApplyOfflineTemplate,
  onSendPrompt,
  onExportZip,
  onSetViewport,
  onRerunPreview,
  onAskCentralBrain,
}) => {
  const [promptInput, setPromptInput] = useState('');
  const [workspaceTab, setWorkspaceTab] = useState<WorkspaceTab>('preview');
  const [mobileSection, setMobileSection] = useState<'chat' | WorkspaceTab>('preview');
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [newProjectName, setNewProjectName] = useState('');
  const [newFileOpen, setNewFileOpen] = useState(false);
  const [newFilePath, setNewFilePath] = useState('');
  const [fileSearchQuery, setFileSearchQuery] = useState('');
  const [renamingFile, setRenamingFile] = useState(false);
  const [renameTargetPath, setRenameTargetPath] = useState('');
  const [fullscreenPreviewOpen, setFullscreenPreviewOpen] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [showPipeline, setShowPipeline] = useState(false);

  useEffect(() => {
    if (!fullscreenPreviewOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFullscreenPreviewOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [fullscreenPreviewOpen]);

  const selectedFile = useMemo(
    () =>
      activeProject.files.find((f) => f.path === selectedFilePath) ||
      activeProject.files[0] ||
      null,
    [activeProject.files, selectedFilePath]
  );

  const latestBuild = activeProject.builds[0] || null;
  const hasCompileErrors = Boolean(latestBuild && !latestBuild.success);
  const hasAnyError = hasCompileErrors || runtimeErrors.length > 0;

  const notify = (msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => setToastMsg((prev) => (prev === msg ? null : prev)), 3200);
  };

  const handleSubmitPrompt = async (e?: React.FormEvent, customText?: string) => {
    if (e) e.preventDefault();
    if (!isManager) return;
    const text = (customText ?? promptInput).trim();
    if (!text || isBuilding) return;
    if (!customText) setPromptInput('');
    setShowPipeline(true);
    await onSendPrompt(text);
    setWorkspaceTab('preview');
    setMobileSection('preview');
  };

  const handleManualCompile = async () => {
    if (!isManager) return;
    const res = await onCompileAndRun();
    if (res.success) {
      notify(`Compilazione riuscita (${res.compiledFileCount} file in ${res.durationMs}ms).`);
      setWorkspaceTab('preview');
    } else {
      notify(`Rilevati ${res.diagnostics.length} errori di compilazione.`);
      setWorkspaceTab('diagnostics');
    }
  };

  const handleZipDownload = async () => {
    const filename = await onExportZip();
    notify(`Progetto esportato in ${filename}`);
  };

  const handleCreateNewProj = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isManager) return;
    const name = newProjectName.trim() || 'Nuova App NOVA';
    await onCreateProject({ name });
    setNewProjectName('');
    setNewProjectOpen(false);
    notify(`Progetto "${name}" creato nell'archivio privato NOVA.`);
  };

  const handleCreateNewFile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isManager || !newFilePath.trim()) return;
    await onCreateFile(newFilePath.trim());
    setNewFilePath('');
    setNewFileOpen(false);
  };

  const handleAutoFixErrors = async () => {
    const compileDiags = (latestBuild?.diagnostics || [])
      .map((d) => `${d.file}: ${d.message}`)
      .join('; ');
    const runtimeStr = runtimeErrors.join('; ');
    const errSummary = [compileDiags, runtimeStr].filter(Boolean).join(' | ');
    await handleSubmitPrompt(
      undefined,
      `Correggi gli errori rilevati e rendi l'applicazione stabile e moderna: ${errSummary}`
    );
  };

  const searchMatches = useMemo(() => {
    const q = fileSearchQuery.trim();
    if (!q || !onSearchInProject) return [];
    return onSearchInProject(q);
  }, [fileSearchQuery, onSearchInProject, activeProject.files]);

  const handleRenameSelectedFile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFile || !onRenameFile || !renameTargetPath.trim()) return;
    const res = await onRenameFile(selectedFile.path, renameTargetPath.trim());
    setRenamingFile(false);
    notify(res.message);
  };

  const allTabItems: Array<{ id: WorkspaceTab; label: string; icon: React.ReactNode; badge?: number }> = [
    { id: 'preview', label: 'Anteprima', icon: <Eye className="h-4 w-4" /> },
    { id: 'code', label: 'File & Codice', icon: <Code2 className="h-4 w-4" />, badge: activeProject.files.length },
    {
      id: 'diagnostics',
      label: 'Build & Test',
      icon: <Terminal className="h-4 w-4" />,
      badge: (latestBuild?.diagnostics.length || 0) + runtimeErrors.length,
    },
    { id: 'versions', label: 'Versioni', icon: <History className="h-4 w-4" />, badge: activeProject.versions.length },
    {
      id: 'tools',
      label: 'Tool & MCP',
      icon: <Cpu className="h-4 w-4" />,
      badge: activeProject.toolHistory?.length || 0,
    },
    { id: 'knowledge', label: 'Tecnica', icon: <BookOpen className="h-4 w-4" /> },
  ];

  const tabItems = isManager ? allTabItems : allTabItems.filter((t) => t.id === 'preview');

  const activeStep =
    pipelineSteps.find((s) => s.status === 'in_progress') ||
    pipelineSteps.find((s) => s.status === 'error');

  if (!loaded) {
    return (
      <div className="rounded-2xl border border-white/10 bg-[#121826] p-8 text-center text-sm text-[#9BAAC4]">
        Inizializzazione archivio privato progetti CREA LA MIA APP...
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Top Studio Header Bar */}
      <section className="rounded-2xl border border-white/10 bg-[#121826] p-4 space-y-3">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3 min-w-0">
            <div className="flex items-center gap-2">
              <Layers className="h-5 w-5 text-[#8CA4FF] shrink-0" />
              <h2 className="text-lg sm:text-xl font-semibold text-[#EDF1FA] whitespace-nowrap">
                CREA LA MIA APP
              </h2>
            </div>

            <span className="hidden sm:inline text-[#475569]" aria-hidden="true">
              /
            </span>

            <select
              aria-label="Seleziona progetto app"
              value={activeProject.meta.id}
              onChange={(e) => void onSelectProject(e.target.value)}
              className="min-h-[40px] max-w-[240px] truncate rounded-xl border border-white/12 bg-[#0E1420] px-3 py-1.5 text-xs font-medium text-[#EDF1FA] focus:border-[#4F6DF5] focus:outline-none"
            >
              {projects.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} (v{p.currentVersion})
                </option>
              ))}
            </select>

            <div className="flex items-center gap-1.5 text-xs tabular-nums">
              {hasAnyError ? (
                <span className="inline-flex items-center gap-1 text-red-300">
                  <AlertTriangle className="h-3.5 w-3.5" />
                  <span>Errori build/sandbox</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-emerald-300">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>
                    v{activeProject.meta.currentVersion} · {activeProject.files.length} file
                  </span>
                </span>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isManager && (
              <>
                <button
                  type="button"
                  onClick={() => setNewProjectOpen((v) => !v)}
                  className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-white/12 bg-[#161E31] px-3 py-1.5 text-xs font-medium text-[#EDF1FA] hover:bg-[#1E2942] cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Plus className="h-3.5 w-3.5 text-[#8CA4FF]" />
                  <span>Nuova App</span>
                </button>

                <button
                  type="button"
                  onClick={() => void handleManualCompile()}
                  className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl bg-[#4F6DF5] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#5F7BFF] cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Play className="h-3.5 w-3.5" />
                  <span>Compila</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    void onSaveVersion(`Snapshot v${activeProject.meta.currentVersion + 1}`);
                    notify('Nuova versione salvata nell’archivio locale NOVA.');
                  }}
                  className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-white/12 bg-[#161E31] px-3 py-1.5 text-xs font-medium text-[#EDF1FA] hover:bg-[#1E2942] cursor-pointer whitespace-nowrap shrink-0"
                >
                  <Save className="h-3.5 w-3.5 text-emerald-300" />
                  <span>Salva versione</span>
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => void handleZipDownload()}
              className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-white/12 bg-[#161E31] px-3 py-1.5 text-xs font-medium text-[#EDF1FA] hover:bg-[#1E2942] cursor-pointer whitespace-nowrap shrink-0"
            >
              <Archive className="h-3.5 w-3.5 text-[#8CA4FF]" />
              <span>Esporta ZIP</span>
            </button>

            <button
              type="button"
              onClick={() =>
                onAskCentralBrain(
                  `Sto sviluppando l'app "${activeProject.meta.name}" (${activeProject.meta.description}). Aiutami a ragionare su requisiti e miglioramenti funzionali.`
                )
              }
              className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-white/12 bg-[#0E1420] px-3 py-1.5 text-xs text-[#CBD5E1] hover:border-[#4F6DF5]/50 hover:text-white cursor-pointer whitespace-nowrap shrink-0"
            >
              <MessageSquare className="h-3.5 w-3.5 text-[#8CA4FF]" />
              <span>Chiedi al Cervello</span>
            </button>

            {isManager && projects.length > 1 && (
              <button
                type="button"
                onClick={() => void onDeleteProject(activeProject.meta.id)}
                className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-xl border border-white/10 bg-[#0E1420] text-[#7D8DA8] hover:text-red-400 cursor-pointer shrink-0"
                aria-label={`Elimina progetto ${activeProject.meta.name}`}
              >
                <Trash2 className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>

        {!isManager && (
          <div className="flex items-start gap-2 rounded-xl border border-white/10 bg-[#0E1420] px-3.5 py-2.5 text-xs text-[#9BAAC4]">
            <Lock className="mt-0.5 h-4 w-4 shrink-0 text-[#8CA4FF]" />
            <span>
              Modalità Utente: puoi testare le anteprime sandbox disponibili ed esportare il pacchetto ZIP, mentre modifica sorgenti e configurazioni tecniche sono riservate al Manager.
            </span>
          </div>
        )}

        {newProjectOpen && (
          <form
            onSubmit={(e) => void handleCreateNewProj(e)}
            className="flex flex-col sm:flex-row gap-2 border-t border-white/8 pt-3"
          >
            <input
              type="text"
              value={newProjectName}
              onChange={(e) => setNewProjectName(e.target.value)}
              placeholder="Nome nuova applicazione (es. Gestione Spese Famiglia)"
              className="min-h-[40px] flex-1 rounded-xl border border-white/12 bg-[#0E1420] px-3 py-2 text-xs text-[#EDF1FA] focus:border-[#4F6DF5] focus:outline-none"
            />
            <button
              type="submit"
              className="min-h-[40px] rounded-xl bg-[#4F6DF5] px-4 py-2 text-xs font-semibold text-white cursor-pointer"
            >
              Crea progetto isolato
            </button>
            <button
              type="button"
              onClick={() => setNewProjectOpen(false)}
              className="min-h-[40px] rounded-xl border border-white/12 px-3 py-2 text-xs text-[#CBD5E1] cursor-pointer"
            >
              Annulla
            </button>
          </form>
        )}

        {toastMsg && (
          <p className="text-xs text-emerald-300 border-t border-white/8 pt-2">{toastMsg}</p>
        )}
      </section>

      {/* Mobile View Switcher (Thumb friendly) */}
      <div className="grid grid-cols-3 sm:grid-cols-7 gap-1 rounded-xl border border-white/10 bg-[#121826] p-1 lg:hidden">
        <button
          type="button"
          onClick={() => setMobileSection('chat')}
          className={`min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium cursor-pointer whitespace-nowrap ${
            mobileSection === 'chat' ? 'bg-[#4F6DF5] text-white' : 'text-[#9BAAC4]'
          }`}
        >
          <MessageSquare className="h-3.5 w-3.5" />
          <span>Chat Dev</span>
        </button>
        {tabItems.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => {
              setMobileSection(t.id);
              setWorkspaceTab(t.id);
            }}
            className={`min-h-[42px] inline-flex items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium cursor-pointer whitespace-nowrap ${
              mobileSection === t.id ? 'bg-[#4F6DF5] text-white' : 'text-[#9BAAC4]'
            }`}
          >
            {t.icon}
            <span className="truncate">{t.label}</span>
          </button>
        ))}
      </div>

      {/* Main Google AI Studio Build-Style Split Layout */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
        {/* LEFT PANE: Development Chat + 11-Phase Engineering Progress */}
        <section
          className={`lg:col-span-5 rounded-2xl border border-white/10 bg-[#121826] flex flex-col overflow-hidden min-h-[540px] lg:h-[680px] ${
            mobileSection !== 'chat' ? 'hidden lg:flex' : 'flex'
          }`}
        >
          <div className="flex items-center justify-between border-b border-white/8 bg-[#0F1522] px-4 py-3">
            <div>
              <h3 className="text-sm font-semibold text-[#EDF1FA]">Chat di Sviluppo</h3>
              <p className="text-[11px] text-[#9BAAC4]">
                Richieste in linguaggio naturale · Archiviata solo su dispositivo
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowPipeline((v) => !v)}
              className="rounded-lg border border-white/10 bg-[#161E31] px-2.5 py-1 text-[11px] text-[#CBD5E1] hover:bg-[#1E2942] cursor-pointer whitespace-nowrap"
            >
              {showPipeline ? 'Nascondi fasi' : '11 Fasi'}
            </button>
          </div>

          {/* Real 11-Phase Execution Pipeline Drawer */}
          {(showPipeline || isBuilding) && (
            <div className="border-b border-white/8 bg-[#0E1420] p-3 space-y-1.5 max-h-48 overflow-y-auto">
              <div className="flex items-center justify-between text-[11px] text-[#8CA4FF] font-medium">
                <span>
                  {isBuilding && activeStep ? activeStep.label : 'Stato processo di sviluppo'}
                </span>
                <span className="tabular-nums">
                  {pipelineSteps.filter((s) => s.status === 'done').length}/11
                </span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1">
                {pipelineSteps.map((st) => (
                  <div
                    key={st.key}
                    className="flex items-center justify-between gap-2 rounded-lg bg-[#121826] px-2.5 py-1 text-[11px]"
                  >
                    <span
                      className={
                        st.status === 'done'
                          ? 'text-emerald-300 truncate'
                          : st.status === 'in_progress'
                            ? 'text-[#8CA4FF] font-medium truncate'
                            : st.status === 'error'
                              ? 'text-red-300 truncate'
                              : 'text-[#64748B] truncate'
                      }
                    >
                      {st.label}
                    </span>
                    <span className="text-[10px] text-[#7D8DA8] shrink-0">
                      {st.status === 'done'
                        ? 'OK'
                        : st.status === 'in_progress'
                          ? '...'
                          : st.status === 'error'
                            ? 'Err'
                            : st.status === 'skipped'
                              ? 'Skip'
                              : '-'}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Chat messages */}
          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            {activeProject.history.length === 0 ? (
              <div className="space-y-4 py-2">
                <div className="rounded-xl border border-white/8 bg-[#0E1420] p-4 space-y-2">
                  <p className="text-xs font-semibold text-[#EDF1FA]">
                    Ambiente autonomo CREA LA MIA APP pronto
                  </p>
                  <p className="text-xs text-[#9BAAC4] leading-relaxed">
                    Descrivi l’applicazione da realizzare o modificare. NOVA consulta{' '}
                    <span className="text-[#CBD8FF]">NOVA TECHNICAL KNOWLEDGE</span>, genera i file
                    separati, compila nella sandbox isolata ed esegue test prima di mostrarti l’anteprima live.
                  </p>
                </div>

                {isManager && (
                  <>
                    <div className="space-y-1.5">
                      <p className="text-[11px] font-medium text-[#9BAAC4]">Richieste rapide:</p>
                      {[
                        'Creiamo un’applicazione per gestire le mie attività.',
                        'Voglio un’applicazione per controllare le mie spese.',
                        'Realizza un gestionale clienti con ricerca e filtri.',
                        'Aggiungi una funzione di ricerca e rendi l’interfaccia più moderna.',
                      ].map((idea) => (
                        <button
                          key={idea}
                          type="button"
                          disabled={isBuilding}
                          onClick={() => void handleSubmitPrompt(undefined, idea)}
                          className="w-full rounded-xl border border-white/8 bg-[#0E1420] px-3 py-2 text-left text-xs text-[#CBD5E1] hover:border-[#4F6DF5]/50 hover:text-white transition-colors cursor-pointer"
                        >
                          {idea}
                        </button>
                      ))}
                    </div>

                    <div className="space-y-1.5 border-t border-white/8 pt-3">
                      <p className="text-[11px] font-medium text-emerald-300">
                        Modelli locali autonomi (funzionano anche offline senza API):
                      </p>
                      <div className="grid grid-cols-3 gap-1.5">
                        <button
                          type="button"
                          onClick={() => void onApplyOfflineTemplate('tasks')}
                          className="rounded-lg border border-white/10 bg-[#161E31] px-2 py-2 text-[11px] text-[#EDF1FA] hover:bg-[#1E2942] cursor-pointer"
                        >
                          App Attività
                        </button>
                        <button
                          type="button"
                          onClick={() => void onApplyOfflineTemplate('expenses')}
                          className="rounded-lg border border-white/10 bg-[#161E31] px-2 py-2 text-[11px] text-[#EDF1FA] hover:bg-[#1E2942] cursor-pointer"
                        >
                          App Spese
                        </button>
                        <button
                          type="button"
                          onClick={() => void onApplyOfflineTemplate('crm')}
                          className="rounded-lg border border-white/10 bg-[#161E31] px-2 py-2 text-[11px] text-[#EDF1FA] hover:bg-[#1E2942] cursor-pointer"
                        >
                          Gestionale
                        </button>
                      </div>
                    </div>
                  </>
                )}
              </div>
            ) : (
              activeProject.history.map((msg) => (
                <div
                  key={msg.id}
                  className={`rounded-xl p-3 text-xs leading-relaxed ${
                    msg.role === 'user'
                      ? 'ml-6 bg-[#4F6DF5]/20 border border-[#4F6DF5]/35 text-[#EDF1FA]'
                      : 'mr-2 bg-[#0E1420] border border-white/8 text-[#CBD5E1]'
                  }`}
                >
                  <p className="whitespace-pre-wrap">{msg.text}</p>
                  {msg.role === 'assistant' && (
                    <div className="mt-2 pt-2 border-t border-white/6 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-[#8CA4FF]">
                      {msg.changedFiles && msg.changedFiles.length > 0 && (
                        <span>File: {msg.changedFiles.join(', ')}</span>
                      )}
                      {msg.toolTraces && msg.toolTraces.length > 0 && (
                        <span>· {msg.toolTraces.length} tool</span>
                      )}
                      {msg.knowledgeUsedIds && msg.knowledgeUsedIds.length > 0 && (
                        <span>· {msg.knowledgeUsedIds.length} schede tecniche</span>
                      )}
                      {msg.engineSource && <span className="text-[#7D8DA8]">· {msg.engineSource}</span>}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>

          {builderError && (
            <div className="mx-3 mb-2 rounded-xl border border-red-500/35 bg-red-950/40 px-3 py-2 text-xs text-red-200">
              {builderError}
            </div>
          )}

          {/* Prompt input form (Manager only) */}
          {isManager ? (
            <form
              onSubmit={(e) => void handleSubmitPrompt(e)}
              className="border-t border-white/8 bg-[#0F1522] p-3 flex gap-2"
            >
              <input
                type="text"
                value={promptInput}
                onChange={(e) => setPromptInput(e.target.value)}
                placeholder="Chiedi una nuova app o una modifica..."
                className="min-h-[44px] flex-1 rounded-xl border border-white/12 bg-[#0B0F19] px-3.5 py-2 text-xs text-[#EDF1FA] placeholder:text-[#64748B] focus:border-[#4F6DF5] focus:outline-none"
              />
              <button
                type="submit"
                disabled={isBuilding || !promptInput.trim()}
                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl bg-[#4F6DF5] px-4 text-xs font-semibold text-white hover:bg-[#5F7BFF] disabled:opacity-50 cursor-pointer shrink-0"
                aria-label="Invia richiesta di sviluppo"
              >
                {isBuilding ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Send className="h-4 w-4" />
                )}
              </button>
            </form>
          ) : (
            <div className="border-t border-white/8 bg-[#0F1522] px-4 py-3 text-xs text-[#9BAAC4]">
              La generazione e modifica delle applicazioni è riservata all’account Manager.
            </div>
          )}
        </section>

        {/* RIGHT PANE: Preview / Explorer & Code / Build & Test / Versions / Technical Knowledge */}
        <section
          className={`lg:col-span-7 rounded-2xl border border-white/10 bg-[#121826] flex flex-col overflow-hidden min-h-[560px] lg:h-[680px] ${
            mobileSection === 'chat' ? 'hidden lg:flex' : 'flex'
          }`}
        >
          {/* Desktop Segmented Workspace Tabs */}
          <div className="hidden lg:flex items-center justify-between gap-2 border-b border-white/8 bg-[#0F1522] px-3 py-2">
            <div className="flex items-center gap-1 overflow-x-auto">
              {tabItems.map((tab) => {
                const active = workspaceTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setWorkspaceTab(tab.id)}
                    className={`min-h-[36px] inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-[#4F6DF5] text-white'
                        : 'text-[#9BAAC4] hover:bg-white/5 hover:text-[#EDF1FA]'
                    }`}
                  >
                    {tab.icon}
                    <span>{tab.label}</span>
                    {typeof tab.badge === 'number' && tab.badge > 0 && (
                      <span className="text-[11px] opacity-80 tabular-nums">({tab.badge})</span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* TAB 1: LIVE ISOLATED PREVIEW */}
          {workspaceTab === 'preview' && (
            <div className="flex-1 flex flex-col overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/8 bg-[#0E1420] px-4 py-2">
                <div className="flex items-center gap-2 text-xs text-[#CBD5E1]">
                  <span>Sandbox isolata</span>
                  {previewActive && sandboxHtml ? (
                    previewReadyDomBytes !== null ? (
                      <span className="text-[11px] text-emerald-300 tabular-nums">
                        · Attiva ({previewReadyDomBytes} B DOM)
                      </span>
                    ) : (
                      <span className="text-[11px] text-[#8CA4FF]">· Avvio in corso</span>
                    )
                  ) : (
                    <span className="text-[11px] text-amber-300">
                      · {hasCompileErrors ? 'Build con errori' : 'Fermata'}
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => void onSetViewport('mobile')}
                    className={`min-h-[34px] inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs cursor-pointer ${
                      activeProject.config.previewViewport === 'mobile'
                        ? 'bg-[#4F6DF5] text-white'
                        : 'border border-white/10 text-[#9BAAC4]'
                    }`}
                  >
                    <Smartphone className="h-3.5 w-3.5" />
                    <span>Mobile</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void onSetViewport('desktop')}
                    className={`min-h-[34px] inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs cursor-pointer ${
                      activeProject.config.previewViewport === 'desktop'
                        ? 'bg-[#4F6DF5] text-white'
                        : 'border border-white/10 text-[#9BAAC4]'
                    }`}
                  >
                    <Monitor className="h-3.5 w-3.5" />
                    <span>Desktop</span>
                  </button>
                  {previewActive && sandboxHtml ? (
                    onStopPreview ? (
                      <button
                        type="button"
                        onClick={() => void onStopPreview()}
                        className="min-h-[34px] inline-flex items-center gap-1 rounded-lg border border-amber-500/35 bg-amber-950/30 px-2.5 py-1 text-xs text-amber-200 hover:bg-amber-950/50 cursor-pointer"
                      >
                        <Square className="h-3 w-3" />
                        <span>Ferma</span>
                      </button>
                    ) : null
                  ) : onStartPreview ? (
                    <button
                      type="button"
                      onClick={() => void onStartPreview()}
                      className="min-h-[34px] inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-xs font-semibold text-white hover:bg-emerald-500 cursor-pointer"
                    >
                      <Play className="h-3.5 w-3.5" />
                      <span>Avvia</span>
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={onRerunPreview}
                    className="min-h-[34px] inline-flex items-center gap-1 rounded-lg border border-white/12 bg-[#161E31] px-2.5 py-1 text-xs text-[#EDF1FA] hover:bg-[#1E2942] cursor-pointer"
                  >
                    <Play className="h-3.5 w-3.5" />
                    <span>Riesegui</span>
                  </button>
                  {previewActive && sandboxHtml && (
                    <button
                      type="button"
                      onClick={() => setFullscreenPreviewOpen(true)}
                      className="min-h-[34px] inline-flex items-center gap-1 rounded-lg border border-white/12 bg-[#161E31] px-2.5 py-1 text-xs text-[#EDF1FA] hover:bg-[#1E2942] cursor-pointer"
                    >
                      <Maximize2 className="h-3.5 w-3.5" />
                      <span>Schermo intero</span>
                    </button>
                  )}
                </div>
              </div>

              {hasAnyError && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-red-500/30 bg-red-950/35 px-4 py-2 text-xs text-red-200">
                  <span className="truncate">
                    {latestBuild?.diagnostics[0]?.message || runtimeErrors[0]}
                  </span>
                  {isManager && (
                    <button
                      type="button"
                      disabled={isBuilding}
                      onClick={() => void handleAutoFixErrors()}
                      className="inline-flex items-center gap-1 rounded-lg bg-red-500 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-red-400 cursor-pointer shrink-0"
                    >
                      <Wrench className="h-3 w-3" />
                      <span>Correggi con NOVA</span>
                    </button>
                  )}
                </div>
              )}

              <div className="flex-1 bg-[#080B13] p-2 sm:p-4 flex justify-center overflow-auto">
                {previewActive && sandboxHtml ? (
                  <iframe
                    key={previewNonce}
                    title={`Anteprima sandbox ${activeProject.meta.name}`}
                    sandbox="allow-scripts allow-forms"
                    srcDoc={sandboxHtml}
                    className={`h-full min-h-[460px] rounded-xl border border-white/12 bg-[#0f172a] transition-all ${
                      activeProject.config.previewViewport === 'mobile'
                        ? 'w-full max-w-[390px]'
                        : 'w-full'
                    }`}
                  />
                ) : (
                  <div className="flex flex-col items-center justify-center gap-3 text-center text-xs text-[#9BAAC4] max-w-sm">
                    <p>
                      {hasCompileErrors
                        ? 'La build presenta errori: controlla la scheda "Build & Test" o usa "Correggi con NOVA".'
                        : 'Sandbox in pausa. Premi "Avvia" o "Compila" per eseguire l’app nella sandbox isolata.'}
                    </p>
                    {onStartPreview && !hasCompileErrors && (
                      <button
                        type="button"
                        onClick={() => void onStartPreview()}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500 cursor-pointer"
                      >
                        <Play className="h-3.5 w-3.5" />
                        <span>Avvia anteprima sandbox</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 2: FILE EXPLORER + SEARCH IN PROJECT + CODE EDITOR */}
          {workspaceTab === 'code' && (
            <div className="flex-1 grid grid-cols-1 md:grid-cols-12 overflow-hidden">
              {/* File explorer + search_in_project */}
              <div className="md:col-span-4 border-b md:border-b-0 md:border-r border-white/8 bg-[#0E1420] flex flex-col overflow-hidden">
                <div className="flex items-center justify-between px-3 py-2.5 border-b border-white/8">
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#CBD5E1]">
                    <FolderOpen className="h-3.5 w-3.5 text-[#8CA4FF]" />
                    <span>File ({activeProject.files.length})</span>
                  </span>
                  {isManager && (
                    <button
                      type="button"
                      onClick={() => setNewFileOpen((v) => !v)}
                      className="inline-flex items-center gap-1 rounded-md border border-white/12 bg-[#161E31] px-2 py-1 text-[11px] text-[#EDF1FA] cursor-pointer"
                    >
                      <FilePlus2 className="h-3 w-3" />
                      <span>Nuovo</span>
                    </button>
                  )}
                </div>

                {onSearchInProject && (
                  <div className="p-2 border-b border-white/8 space-y-1.5">
                    <div className="relative">
                      <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B]" />
                      <input
                        type="text"
                        value={fileSearchQuery}
                        onChange={(e) => setFileSearchQuery(e.target.value)}
                        placeholder="Cerca nel progetto..."
                        className="min-h-[34px] w-full rounded-lg border border-white/10 bg-[#121826] pl-8 pr-7 text-[11px] text-[#EDF1FA] placeholder:text-[#64748B] focus:border-[#4F6DF5] focus:outline-none"
                      />
                      {fileSearchQuery && (
                        <button
                          type="button"
                          onClick={() => setFileSearchQuery('')}
                          className="absolute right-2 top-1/2 -translate-y-1/2 text-[#64748B] hover:text-white cursor-pointer"
                          aria-label="Pulisci ricerca"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                    {fileSearchQuery.trim() && (
                      <div className="max-h-28 overflow-y-auto space-y-1">
                        {searchMatches.length === 0 ? (
                          <p className="text-[10px] text-[#7D8DA8] px-1">Nessuna riga trovata.</p>
                        ) : (
                          searchMatches.map((m, i) => (
                            <button
                              key={`${m.path}_${m.line}_${i}`}
                              type="button"
                              onClick={() => onSelectFile(m.path)}
                              className="w-full rounded-md bg-[#121826] px-2 py-1 text-left hover:bg-[#18223A] cursor-pointer"
                            >
                              <p className="font-mono text-[10px] text-[#8CA4FF] truncate">
                                {m.path}:{m.line}
                              </p>
                              <p className="font-mono text-[10px] text-[#CBD5E1] truncate">
                                {m.preview}
                              </p>
                            </button>
                          ))
                        )}
                      </div>
                    )}
                  </div>
                )}

                {newFileOpen && (
                  <form
                    onSubmit={(e) => void handleCreateNewFile(e)}
                    className="p-2 border-b border-white/8 space-y-1.5"
                  >
                    <input
                      type="text"
                      value={newFilePath}
                      onChange={(e) => setNewFilePath(e.target.value)}
                      placeholder="src/components/Card.tsx"
                      className="min-h-[34px] w-full rounded-lg border border-white/12 bg-[#121826] px-2.5 text-[11px] font-mono text-[#EDF1FA]"
                    />
                    <button
                      type="submit"
                      className="w-full rounded-lg bg-[#4F6DF5] py-1 text-[11px] font-semibold text-white cursor-pointer"
                    >
                      Crea file
                    </button>
                  </form>
                )}

                <div className="flex-1 overflow-y-auto p-1.5 space-y-0.5 max-h-44 md:max-h-none">
                  {activeProject.files.map((file) => {
                    const active = selectedFile?.path === file.path;
                    return (
                      <div
                        key={file.path}
                        className={`flex items-center justify-between rounded-lg px-2.5 py-1.5 text-xs ${
                          active
                            ? 'bg-[#4F6DF5]/20 text-white font-medium'
                            : 'text-[#9BAAC4] hover:bg-white/5 hover:text-[#EDF1FA]'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setRenamingFile(false);
                            onSelectFile(file.path);
                          }}
                          className="flex-1 flex items-center gap-1.5 text-left truncate cursor-pointer font-mono text-[11px]"
                        >
                          <FileCode2 className="h-3.5 w-3.5 shrink-0 text-[#8CA4FF]" />
                          <span className="truncate">{file.path}</span>
                        </button>
                        {isManager && activeProject.files.length > 1 && (
                          <button
                            type="button"
                            onClick={() => void onDeleteFile(file.path)}
                            className="p-1 text-[#64748B] hover:text-red-400 cursor-pointer shrink-0"
                            aria-label={`Elimina ${file.path}`}
                          >
                            <Trash2 className="h-3 w-3" />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Editor */}
              <div className="md:col-span-8 flex flex-col overflow-hidden">
                {selectedFile && (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/8 bg-[#0F1522] px-3 py-2">
                      {renamingFile && onRenameFile ? (
                        <form
                          onSubmit={(e) => void handleRenameSelectedFile(e)}
                          className="flex flex-1 items-center gap-1.5 min-w-0"
                        >
                          <input
                            type="text"
                            value={renameTargetPath}
                            onChange={(e) => setRenameTargetPath(e.target.value)}
                            className="min-h-[30px] flex-1 rounded-md border border-[#4F6DF5]/50 bg-[#0B0F19] px-2 font-mono text-xs text-[#EDF1FA]"
                          />
                          <button
                            type="submit"
                            className="rounded-md bg-[#4F6DF5] px-2.5 py-1 text-[11px] font-semibold text-white cursor-pointer"
                          >
                            Salva
                          </button>
                          <button
                            type="button"
                            onClick={() => setRenamingFile(false)}
                            className="rounded-md border border-white/12 px-2 py-1 text-[11px] text-[#CBD5E1] cursor-pointer"
                          >
                            Annulla
                          </button>
                        </form>
                      ) : (
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-mono text-xs text-[#EDF1FA] truncate">
                            {selectedFile.path}
                          </span>
                          {isManager && onRenameFile && (
                            <button
                              type="button"
                              onClick={() => {
                                setRenameTargetPath(selectedFile.path);
                                setRenamingFile(true);
                              }}
                              className="inline-flex items-center gap-1 rounded-md border border-white/10 bg-[#161E31] px-2 py-0.5 text-[10px] text-[#CBD5E1] hover:text-white cursor-pointer shrink-0"
                            >
                              <Edit3 className="h-3 w-3" />
                              <span>Rinomina</span>
                            </button>
                          )}
                        </div>
                      )}
                      {isManager && (
                        <button
                          type="button"
                          onClick={() => void handleManualCompile()}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-[#4F6DF5] px-3 py-1 text-[11px] font-semibold text-white cursor-pointer shrink-0"
                        >
                          <Play className="h-3 w-3" />
                          <span>Compila modifica</span>
                        </button>
                      )}
                    </div>
                    <textarea
                      aria-label={`Editor codice ${selectedFile.path}`}
                      spellCheck={false}
                      readOnly={!isManager}
                      value={selectedFile.content}
                      onChange={(e) => {
                        if (isManager) void onUpdateFile(selectedFile.path, e.target.value);
                      }}
                      className="flex-1 w-full resize-none bg-[#0B0F19] p-3.5 font-mono text-xs leading-relaxed text-[#E2E8F0] focus:outline-none min-h-[380px]"
                    />
                  </>
                )}
              </div>
            </div>
          )}

          {/* TAB 3: BUILD DIAGNOSTICS, TESTS & SANDBOX CONSOLE */}
          {workspaceTab === 'diagnostics' && (
            <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs">
              <div className="rounded-xl border border-white/10 bg-[#0E1420] p-4 space-y-2.5">
                <div className="flex items-center justify-between">
                  <h4 className="font-semibold text-[#EDF1FA]">Esito ultima compilazione</h4>
                  {latestBuild && (
                    <span className="text-[11px] text-[#9BAAC4] tabular-nums">
                      {latestBuild.compilerEngine} · {latestBuild.durationMs}ms ·{' '}
                      {Math.round(latestBuild.bundleSizeBytes / 1024)} KB
                    </span>
                  )}
                </div>
                {latestBuild ? (
                  <>
                    <p className={latestBuild.success ? 'text-emerald-300' : 'text-red-300'}>
                      {latestBuild.summary}
                    </p>
                    <div className="space-y-1.5 pt-1">
                      {latestBuild.testChecks.map((chk) => (
                        <div
                          key={chk.name}
                          className="flex items-center justify-between rounded-lg bg-[#121826] px-3 py-2"
                        >
                          <span className="text-[#CBD5E1]">{chk.name}</span>
                          <span className={chk.passed ? 'text-emerald-300' : 'text-red-300'}>
                            {chk.passed ? 'Superato' : chk.detail}
                          </span>
                        </div>
                      ))}
                    </div>
                    {latestBuild.diagnostics.length > 0 && (
                      <div className="space-y-1.5 pt-2">
                        <p className="font-semibold text-red-300">Errori rilevati:</p>
                        {latestBuild.diagnostics.map((d, i) => (
                          <div
                            key={`${d.file}_${i}`}
                            className="rounded-lg border border-red-500/30 bg-red-950/30 p-2.5 font-mono text-[11px] text-red-200"
                          >
                            {d.file}: {d.message}
                          </div>
                        ))}
                      </div>
                    )}
                  </>
                ) : (
                  <p className="text-[#9BAAC4]">Nessuna compilazione eseguita ancora.</p>
                )}
              </div>

              <div className="rounded-xl border border-white/10 bg-[#0E1420] p-4 space-y-2">
                <h4 className="font-semibold text-[#EDF1FA]">
                  Console & Errori Runtime Sandbox ({consoleLogs.length})
                </h4>
                {consoleLogs.length === 0 ? (
                  <p className="text-[#7D8DA8]">Nessun log o errore emesso dalla sandbox corrente.</p>
                ) : (
                  <div className="space-y-1 max-h-56 overflow-y-auto font-mono text-[11px]">
                    {consoleLogs.map((log) => (
                      <div
                        key={log.id}
                        className={`rounded px-2 py-1 ${
                          log.level === 'error'
                            ? 'bg-red-950/40 text-red-200'
                            : log.level === 'warn'
                              ? 'bg-amber-950/40 text-amber-200'
                              : 'bg-[#121826] text-[#CBD5E1]'
                        }`}
                      >
                        [{log.level}] {log.text}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* TAB 4: VERSIONS & CHANGE HISTORY */}
          {workspaceTab === 'versions' && (
            <div className="flex-1 overflow-y-auto p-4 space-y-3 text-xs">
              <div className="flex items-center justify-between">
                <p className="text-[#9BAAC4]">
                  Versioni salvate localmente in <span className="font-mono text-[#CBD5E1]">NOVA/app_projects/</span>.
                </p>
                <button
                  type="button"
                  onClick={() => void handleZipDownload()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#4F6DF5] px-3 py-1.5 text-xs font-semibold text-white cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Esporta ZIP v{activeProject.meta.currentVersion}</span>
                </button>
              </div>

              <div className="divide-y divide-white/8 rounded-xl border border-white/10 bg-[#0E1420]">
                {activeProject.versions.map((ver) => (
                  <div key={ver.id} className="p-3.5 flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-semibold text-[#EDF1FA] tabular-nums">
                        v{ver.versionNumber} · {ver.label}
                      </p>
                      <p className="mt-0.5 text-[11px] text-[#9BAAC4] tabular-nums">
                        {new Date(ver.createdAt).toLocaleString('it-IT')} · {ver.fileCount} file ·{' '}
                        <span className={ver.buildSuccess ? 'text-emerald-300' : 'text-red-300'}>
                          {ver.buildSuccess ? 'Build OK' : 'Con errori'}
                        </span>
                      </p>
                      {ver.changedFiles.length > 0 && (
                        <p className="mt-1 font-mono text-[11px] text-[#8CA4FF] truncate">
                          File modificati: {ver.changedFiles.join(', ')}
                        </p>
                      )}
                    </div>
                    {isManager && (
                      <button
                        type="button"
                        onClick={() => {
                          void onRestoreVersion(ver.id);
                          notify(`Ripristinata versione v${ver.versionNumber}`);
                          setWorkspaceTab('preview');
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-white/12 bg-[#161E31] px-2.5 py-1.5 text-[11px] text-[#EDF1FA] hover:bg-[#1E2942] cursor-pointer shrink-0"
                      >
                        <RotateCcw className="h-3 w-3" />
                        <span>Ripristina</span>
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* TAB 5: TOOL & MCP REGISTRY */}
          {workspaceTab === 'tools' && (
            <div className="flex-1 overflow-y-auto p-4">
              <ToolRegistryPanel
                toolHistory={activeProject.toolHistory || []}
                onRunWorkspaceTool={isManager ? onRunWorkspaceTool : undefined}
              />
            </div>
          )}

          {/* TAB 6: NOVA TECHNICAL KNOWLEDGE CONTEXTUAL */}
          {workspaceTab === 'knowledge' && (
            <div className="flex-1 overflow-y-auto p-4">
              <TechnicalKnowledgePanel
                compact
                readOnly={!isManager}
                entries={knowledgeEntries}
                loaded={knowledgeLoaded}
                highlightedIds={lastHighlightedKnowledgeIds}
                onAddEntry={onAddKnowledgeEntry}
                onUpdateEntry={onUpdateKnowledgeEntry}
                onDeleteEntry={onDeleteKnowledgeEntry}
              />
            </div>
          )}
        </section>
      </div>

      {/* Fullscreen Sandbox Preview Modal (Smartphone & Desktop optimized) */}
      {fullscreenPreviewOpen &&
        previewActive &&
        sandboxHtml &&
        createPortal(
          <div
            className="fixed inset-0 z-[100] flex flex-col bg-[#080B13]"
            role="dialog"
            aria-modal="true"
            aria-label={`Anteprima schermo intero ${activeProject.meta.name}`}
          >
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-white/10 bg-[#121826] px-4 py-2.5">
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-[#EDF1FA]">
                  {activeProject.meta.name} — Anteprima Sandbox Isolata
                </p>
                {previewReadyDomBytes !== null && (
                  <p className="text-[11px] text-emerald-300 tabular-nums">
                    DOM attivo ({previewReadyDomBytes} B)
                  </p>
                )}
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void onSetViewport('mobile')}
                  className={`min-h-[36px] inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs cursor-pointer ${
                    activeProject.config.previewViewport === 'mobile'
                      ? 'bg-[#4F6DF5] text-white'
                      : 'border border-white/12 text-[#CBD5E1]'
                  }`}
                >
                  <Smartphone className="h-3.5 w-3.5" />
                  <span>Mobile</span>
                </button>
                <button
                  type="button"
                  onClick={() => void onSetViewport('desktop')}
                  className={`min-h-[36px] inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs cursor-pointer ${
                    activeProject.config.previewViewport === 'desktop'
                      ? 'bg-[#4F6DF5] text-white'
                      : 'border border-white/12 text-[#CBD5E1]'
                  }`}
                >
                  <Monitor className="h-3.5 w-3.5" />
                  <span>Desktop</span>
                </button>
                <button
                  type="button"
                  onClick={() => setFullscreenPreviewOpen(false)}
                  className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg bg-[#1C2740] border border-white/15 px-3 py-1 text-xs font-semibold text-white hover:bg-[#273659] cursor-pointer"
                >
                  <Minimize2 className="h-3.5 w-3.5" />
                  <span>Chiudi</span>
                </button>
              </div>
            </div>
            <div className="flex-1 overflow-auto p-2 sm:p-4 flex justify-center">
              <iframe
                key={`fs_${previewNonce}`}
                title={`Anteprima schermo intero ${activeProject.meta.name}`}
                sandbox="allow-scripts allow-forms"
                srcDoc={sandboxHtml}
                className={`h-full min-h-[75vh] rounded-xl border border-white/12 bg-[#0f172a] transition-all ${
                  activeProject.config.previewViewport === 'mobile'
                    ? 'w-full max-w-[420px]'
                    : 'w-full'
                }`}
              />
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};
