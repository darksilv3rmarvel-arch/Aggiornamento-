import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AppBuildResult,
  AppBuilderToolName,
  AppProjectMeta,
  AppProjectRecord,
  AppProjectType,
  AppProjectVersion,
  BrainToBuilderHandoff,
  BuildPipelineStep,
  BuilderChatMessage,
  SandboxConsoleEntry,
  TechnicalKnowledgeCategory,
  TechnicalKnowledgeEntry,
  ToolExecutionTrace,
} from '../types/appBuilder';
import type { NovaIdentity } from '../types/nova';
import type { UniversalChatHit } from '../types/universalMemory';
import { compileProjectToSandboxHtml } from '../services/novaAppCompiler';
import { buildIsolatedSandboxDocument, parseSandboxMessageEvent } from '../services/novaAppSandbox';
import {
  createStarterProjectRecord,
  deleteAppProjectRecord,
  exportAppProjectZip,
  initializeAppProjectsStore,
  loadAppProjectRecord,
  saveAppProjectRecord,
  setActiveAppProjectId,
} from '../services/novaAppProjectsVault';
import {
  buildLocalAutonomousTemplateFiles,
  createInitialPipelineSteps,
  mergeUpdatedProjectFiles,
  runAutonomousAppBuildCycle,
} from '../services/appBuilderEngine';
import {
  executeAppBuilderTool,
  type ProjectSearchMatch,
  type ToolExecutionOutcome,
} from '../services/appBuilderTools';

export function useAppBuilder(params: {
  identity: NovaIdentity;
  knowledgeEntries: TechnicalKnowledgeEntry[];
  onFindUniversalChatContext?: (query: string) => UniversalChatHit[];
  onRecordVerifiedProcedure: (input: {
    title: string;
    category: TechnicalKnowledgeCategory;
    purpose: string;
    procedure: string;
    integrationPattern?: string;
    localAutonomousAlternative?: string;
    sourceRef: string;
    example?: string;
  }) => Promise<unknown>;
  onRecordVerifiedErrorFix: (input: {
    errorPattern: string;
    cause: string;
    solution: string;
    sourceRef: string;
  }) => Promise<unknown>;
  enabled?: boolean;
}) {
  const builderEnabled = params.enabled !== false;
  const [loaded, setLoaded] = useState(false);
  const [projects, setProjects] = useState<AppProjectMeta[]>([]);
  const [activeProject, setActiveProject] = useState<AppProjectRecord>(() =>
    createStarterProjectRecord()
  );
  const [selectedFilePath, setSelectedFilePath] = useState<string>('src/App.tsx');
  const [pipelineSteps, setPipelineSteps] = useState<BuildPipelineStep[]>(
    createInitialPipelineSteps
  );
  const [isBuilding, setIsBuilding] = useState(false);
  const [builderError, setBuilderError] = useState<string | null>(null);
  const [sandboxHtml, setSandboxHtml] = useState<string>('');
  const [previewActive, setPreviewActive] = useState<boolean>(false);
  const [runChannelId, setRunChannelId] = useState<string>(() =>
    crypto.randomUUID().replace(/-/g, '')
  );
  const [previewNonce, setPreviewNonce] = useState(0);
  const [consoleLogs, setConsoleLogs] = useState<SandboxConsoleEntry[]>([]);
  const [runtimeErrors, setRuntimeErrors] = useState<string[]>([]);
  const [previewReadyDomBytes, setPreviewReadyDomBytes] = useState<number | null>(null);
  const [lastHighlightedKnowledgeIds, setLastHighlightedKnowledgeIds] = useState<string[]>([]);

  const activeProjectRef = useRef(activeProject);
  activeProjectRef.current = activeProject;
  const runChannelRef = useRef(runChannelId);
  runChannelRef.current = runChannelId;
  const consoleLogsRef = useRef(consoleLogs);
  consoleLogsRef.current = consoleLogs;
  const runtimeErrorsRef = useRef(runtimeErrors);
  runtimeErrorsRef.current = runtimeErrors;

  const compileAndMount = useCallback((project: AppProjectRecord): AppBuildResult => {
    const { compiledHtml, buildResult } = compileProjectToSandboxHtml(project.files, project.config);
    const nextChannel = crypto.randomUUID().replace(/-/g, '');
    runChannelRef.current = nextChannel;
    setRunChannelId(nextChannel);
    setConsoleLogs([]);
    setRuntimeErrors([]);
    setPreviewReadyDomBytes(null);
    if (buildResult.success) {
      setSandboxHtml(buildIsolatedSandboxDocument(compiledHtml, nextChannel));
      setPreviewActive(true);
      setPreviewNonce((n) => n + 1);
    } else {
      setSandboxHtml('');
      setPreviewActive(false);
    }
    return buildResult;
  }, []);

  // Load persisted projects from NOVA/app_projects when enabled
  useEffect(() => {
    if (!builderEnabled) {
      setProjects([]);
      setLoaded(false);
      setSandboxHtml('');
      setPreviewActive(false);
      return;
    }
    let cancelled = false;
    (async () => {
      const store = await initializeAppProjectsStore();
      if (cancelled) return;
      setProjects(store.projects);
      setActiveProject(store.activeProject);
      const firstFile =
        store.activeProject.files.find((f) => f.path === 'src/App.tsx')?.path ||
        store.activeProject.files[0]?.path ||
        'src/App.tsx';
      setSelectedFilePath(firstFile);
      compileAndMount(store.activeProject);
      setLoaded(true);
    })();
    return () => {
      cancelled = true;
    };
  }, [builderEnabled, compileAndMount]);

  // Listen to strict postMessage bridge from isolated sandbox iframe
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      const parsed = parseSandboxMessageEvent(event.data, runChannelRef.current);
      if (!parsed) return;
      if (parsed.kind === 'console' && parsed.consoleEntry) {
        setConsoleLogs((prev) => [...prev.slice(-80), parsed.consoleEntry!]);
      } else if (parsed.kind === 'runtime_error' && parsed.errorMessage) {
        const errText = parsed.errorMessage;
        setRuntimeErrors((prev) => (prev.includes(errText) ? prev : [...prev, errText]));
        setConsoleLogs((prev) => [
          ...prev.slice(-80),
          {
            id: `rt_${crypto.randomUUID().replace(/-/g, '').slice(0, 8)}`,
            level: 'error',
            text: errText,
            timestamp: new Date().toISOString(),
          },
        ]);
      } else if (parsed.kind === 'ready') {
        setPreviewReadyDomBytes(parsed.domBytes ?? 0);
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  const persistProjectState = useCallback(async (nextRecord: AppProjectRecord) => {
    activeProjectRef.current = nextRecord;
    setActiveProject(nextRecord);
    setProjects((prev) => {
      const others = prev.filter((p) => p.id !== nextRecord.meta.id);
      return [nextRecord.meta, ...others];
    });
    await saveAppProjectRecord(nextRecord, true);
  }, []);

  const appendToolTrace = useCallback(
    async (trace: ToolExecutionTrace, nextFiles?: AppProjectRecord['files'], nextBuild?: AppBuildResult) => {
      const current = activeProjectRef.current;
      const now = new Date().toISOString();
      const updatedFiles = nextFiles ?? current.files;
      const nextRecord: AppProjectRecord = {
        ...current,
        files: updatedFiles,
        builds: nextBuild ? [nextBuild, ...current.builds].slice(0, 20) : current.builds,
        toolHistory: [trace, ...(current.toolHistory || [])].slice(0, 50),
        meta: {
          ...current.meta,
          fileCount: updatedFiles.length,
          ...(nextBuild ? { lastBuildSuccess: nextBuild.success } : {}),
          updatedAt: now,
        },
      };
      await persistProjectState(nextRecord);
    },
    [persistProjectState]
  );

  const createProject = useCallback(
    async (opts?: {
      name?: string;
      description?: string;
      appType?: AppProjectType;
      originFromBrainPrompt?: string;
    }) => {
      const fresh = createStarterProjectRecord(opts);
      const bld = compileAndMount(fresh);
      fresh.builds = [bld];
      fresh.meta.lastBuildSuccess = bld.success;
      await persistProjectState(fresh);
      setSelectedFilePath('src/App.tsx');
      setBuilderError(null);
      return fresh;
    },
    [compileAndMount, persistProjectState]
  );

  const selectProject = useCallback(
    async (projectId: string) => {
      if (projectId === activeProjectRef.current.meta.id) return;
      const loadedProj = await loadAppProjectRecord(projectId);
      if (!loadedProj) return;
      await setActiveAppProjectId(projectId);
      setActiveProject(loadedProj);
      setSelectedFilePath(
        loadedProj.files.find((f) => f.path === 'src/App.tsx')?.path ||
          loadedProj.files[0]?.path ||
          'src/App.tsx'
      );
      compileAndMount(loadedProj);
      setBuilderError(null);
    },
    [compileAndMount]
  );

  const deleteProject = useCallback(
    async (projectId: string) => {
      const res = await deleteAppProjectRecord(projectId);
      setProjects(res.projects);
      setActiveProject(res.nextActive);
      setSelectedFilePath(res.nextActive.files[0]?.path || 'src/App.tsx');
      compileAndMount(res.nextActive);
    },
    [compileAndMount]
  );

  const runWorkspaceTool = useCallback(
    async (tool: AppBuilderToolName, args: Record<string, unknown> = {}): Promise<ToolExecutionOutcome> => {
      const current = activeProjectRef.current;
      const outcome = executeAppBuilderTool(tool, args, {
        projectId: current.meta.id,
        files: current.files,
        config: current.config,
        runtimeErrors: runtimeErrorsRef.current,
        consoleLogs: consoleLogsRef.current,
      });

      if (tool === 'start_preview') {
        if (outcome.ok && outcome.sandboxHtml && outcome.runChannelId) {
          runChannelRef.current = outcome.runChannelId;
          setRunChannelId(outcome.runChannelId);
          setConsoleLogs([]);
          setRuntimeErrors([]);
          setPreviewReadyDomBytes(null);
          setSandboxHtml(outcome.sandboxHtml);
          setPreviewActive(true);
          setPreviewNonce((n) => n + 1);
        } else {
          setSandboxHtml('');
          setPreviewActive(false);
        }
      } else if (tool === 'stop_preview') {
        setSandboxHtml('');
        setPreviewActive(false);
        setPreviewReadyDomBytes(null);
      }

      if (outcome.ok && outcome.files) {
        if (tool === 'create_file' && outcome.changedFiles?.[0]) {
          setSelectedFilePath(outcome.changedFiles[0]);
        } else if (tool === 'rename_file' && outcome.changedFiles?.[1]) {
          setSelectedFilePath(outcome.changedFiles[1]);
        } else if (tool === 'delete_file' && !outcome.files.some((f) => f.path === selectedFilePath)) {
          setSelectedFilePath(outcome.files[0]?.path || '');
        }
      }

      await appendToolTrace(outcome.trace, outcome.files, outcome.buildResult);
      return outcome;
    },
    [appendToolTrace, selectedFilePath]
  );

  const updateProjectFile = useCallback(
    async (filePath: string, content: string) => {
      const current = activeProjectRef.current;
      const now = new Date().toISOString();
      const nextFiles = current.files.map((f) =>
        f.path === filePath ? { ...f, content, updatedAt: now } : f
      );
      const next: AppProjectRecord = {
        ...current,
        files: nextFiles,
        meta: { ...current.meta, updatedAt: now },
      };
      await persistProjectState(next);
    },
    [persistProjectState]
  );

  const createProjectFile = useCallback(
    async (rawPath: string) => {
      const ext = rawPath.split('.').pop()?.toLowerCase();
      const starter =
        ext === 'tsx'
          ? `import React from 'react';\n\nexport function Component() {\n  return <div>Nuovo componente</div>;\n}\n`
          : ext === 'ts'
            ? `export const placeholder = true;\n`
            : '';
      await runWorkspaceTool('create_file', { path: rawPath, content: starter });
    },
    [runWorkspaceTool]
  );

  const renameProjectFile = useCallback(
    async (oldPath: string, newPath: string): Promise<ToolExecutionOutcome> => {
      return await runWorkspaceTool('rename_file', { oldPath, newPath });
    },
    [runWorkspaceTool]
  );

  const deleteProjectFile = useCallback(
    async (filePath: string) => {
      const outcome = await runWorkspaceTool('delete_file', { path: filePath });
      if (outcome.ok && outcome.files) {
        compileAndMount({ ...activeProjectRef.current, files: outcome.files });
      }
    },
    [compileAndMount, runWorkspaceTool]
  );

  const searchInActiveProject = useCallback(
    (query: string): ProjectSearchMatch[] => {
      const outcome = executeAppBuilderTool(
        'search_in_project',
        { query },
        {
          projectId: activeProjectRef.current.meta.id,
          files: activeProjectRef.current.files,
          config: activeProjectRef.current.config,
        }
      );
      return outcome.ok && Array.isArray(outcome.data) ? (outcome.data as ProjectSearchMatch[]) : [];
    },
    []
  );

  const compileAndRunPreview = useCallback(async () => {
    const current = activeProjectRef.current;
    const bld = compileAndMount(current);
    const trace: ToolExecutionTrace = {
      id: `tool_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`,
      tool: 'run_build',
      ok: bld.success,
      summary: bld.summary,
      affectedFiles: current.files.map((f) => f.path).slice(0, 8),
      timestamp: new Date().toISOString(),
    };
    await appendToolTrace(trace, current.files, bld);
    return bld;
  }, [appendToolTrace, compileAndMount]);

  const startPreview = useCallback(async () => {
    return await runWorkspaceTool('start_preview', {});
  }, [runWorkspaceTool]);

  const stopPreview = useCallback(async () => {
    return await runWorkspaceTool('stop_preview', {});
  }, [runWorkspaceTool]);

  const saveManualVersion = useCallback(
    async (label = 'Snapshot manuale') => {
      const current = activeProjectRef.current;
      const now = new Date().toISOString();
      const nextNum = current.meta.currentVersion + 1;
      const version: AppProjectVersion = {
        id: `ver_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`,
        versionNumber: nextNum,
        label,
        createdAt: now,
        fileCount: current.files.length,
        changedFiles: current.files.map((f) => f.path),
        buildSuccess: current.meta.lastBuildSuccess !== false,
        filesSnapshot: current.files,
        dependenciesSnapshot: current.dependencies,
      };
      const next: AppProjectRecord = {
        ...current,
        versions: [version, ...current.versions].slice(0, 25),
        meta: { ...current.meta, currentVersion: nextNum, updatedAt: now },
      };
      await persistProjectState(next);
    },
    [persistProjectState]
  );

  const restoreVersion = useCallback(
    async (versionId: string) => {
      const current = activeProjectRef.current;
      const ver = current.versions.find((v) => v.id === versionId);
      if (!ver) return;
      const now = new Date().toISOString();
      const nextNum = current.meta.currentVersion + 1;
      const restoreSnap: AppProjectVersion = {
        id: `ver_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`,
        versionNumber: nextNum,
        label: `Ripristinata v${ver.versionNumber}: ${ver.label}`,
        createdAt: now,
        fileCount: ver.filesSnapshot.length,
        changedFiles: ver.changedFiles,
        buildSuccess: ver.buildSuccess,
        filesSnapshot: ver.filesSnapshot,
        dependenciesSnapshot: ver.dependenciesSnapshot,
      };
      const next: AppProjectRecord = {
        ...current,
        files: ver.filesSnapshot,
        dependencies: ver.dependenciesSnapshot,
        versions: [restoreSnap, ...current.versions].slice(0, 25),
        meta: {
          ...current.meta,
          currentVersion: nextNum,
          fileCount: ver.filesSnapshot.length,
          updatedAt: now,
        },
      };
      compileAndMount(next);
      await persistProjectState(next);
    },
    [compileAndMount, persistProjectState]
  );

  const applyOfflineVerifiedTemplate = useCallback(
    async (kind: 'tasks' | 'expenses' | 'crm') => {
      const tpl = buildLocalAutonomousTemplateFiles(kind);
      const current = activeProjectRef.current;
      const now = new Date().toISOString();
      const { mergedFiles, changedFiles } = mergeUpdatedProjectFiles(current.files, tpl.files);
      const nextConfig = { ...current.config, appType: tpl.appType };
      const nextTemp: AppProjectRecord = {
        ...current,
        config: nextConfig,
        files: mergedFiles,
      };
      const bld = compileAndMount(nextTemp);
      const nextVer = current.meta.currentVersion + 1;

      const templateTrace: ToolExecutionTrace = {
        id: `tool_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`,
        tool: 'write_file',
        ok: bld.success,
        summary: `Applicato modello autonomo "${tpl.name}" (${changedFiles.length} file)`,
        affectedFiles: changedFiles,
        timestamp: now,
      };

      const assistantMsg: BuilderChatMessage = {
        id: `bmsg_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`,
        role: 'assistant',
        text: `Modello autonomo locale "${tpl.name}" compilato e avviato in sandbox senza chiamare API esterne.`,
        timestamp: now,
        changedFiles,
        toolTraces: [templateTrace],
        buildSuccess: bld.success,
        engineSource: 'Modello locale autonomo',
      };

      const version: AppProjectVersion = {
        id: `ver_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`,
        versionNumber: nextVer,
        label: tpl.name,
        createdAt: now,
        fileCount: mergedFiles.length,
        changedFiles,
        buildSuccess: bld.success,
        filesSnapshot: mergedFiles,
        dependenciesSnapshot: current.dependencies,
      };

      const next: AppProjectRecord = {
        ...nextTemp,
        history: [...current.history, assistantMsg],
        versions: [version, ...current.versions].slice(0, 25),
        builds: [bld, ...current.builds].slice(0, 20),
        toolHistory: [templateTrace, ...(current.toolHistory || [])].slice(0, 50),
        meta: {
          ...current.meta,
          name: tpl.name,
          description: tpl.description,
          appType: tpl.appType,
          currentVersion: nextVer,
          fileCount: mergedFiles.length,
          lastBuildSuccess: bld.success,
          updatedAt: now,
        },
      };
      setSelectedFilePath('src/App.tsx');
      await persistProjectState(next);
    },
    [compileAndMount, persistProjectState]
  );

  const sendBuilderPrompt = useCallback(
    async (rawPrompt: string, brainContext?: string, targetProject?: AppProjectRecord) => {
      const prompt = rawPrompt.trim();
      if (!prompt || isBuilding) return;

      const current = targetProject || activeProjectRef.current;
      const now = new Date().toISOString();
      const userMsg: BuilderChatMessage = {
        id: `bmsg_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`,
        role: 'user',
        text: prompt,
        timestamp: now,
      };

      setBuilderError(null);
      setIsBuilding(true);
      setPipelineSteps(createInitialPipelineSteps());

      try {
        const universalChatHits = params.onFindUniversalChatContext
          ? params.onFindUniversalChatContext(`${prompt} ${current.meta.name}`)
          : [];

        const result = await runAutonomousAppBuildCycle({
          prompt,
          project: current,
          knowledgeEntries: params.knowledgeEntries,
          universalChatHits,
          identity: params.identity,
          brainContext,
          onStepUpdate: setPipelineSteps,
        });

        setLastHighlightedKnowledgeIds(result.knowledgeUsedIds);

        // Compile into isolated sandbox HTML when build succeeds
        const nextConfig = { ...current.config, appType: result.appType };
        const nextChannel = crypto.randomUUID().replace(/-/g, '');
        runChannelRef.current = nextChannel;
        setRunChannelId(nextChannel);
        setConsoleLogs([]);
        setRuntimeErrors([]);
        setPreviewReadyDomBytes(null);
        if (result.buildResult.success) {
          setSandboxHtml(buildIsolatedSandboxDocument(result.compiledHtml, nextChannel));
          setPreviewActive(true);
          setPreviewNonce((n) => n + 1);
        } else {
          setSandboxHtml('');
          setPreviewActive(false);
        }

        // Persist verified technical knowledge learned ONLY when compilation succeeded!
        const learnedIds: string[] = [];
        if (result.buildResult.success) {
          for (const note of result.learnedNotes.slice(0, 2)) {
            const saved = (await params.onRecordVerifiedProcedure({
              title: note.title,
              category: note.category,
              purpose: note.purpose,
              procedure: note.procedure,
              sourceRef: `Build riuscita progetto "${result.appName || current.meta.name}"`,
            })) as { id?: string } | undefined;
            if (saved?.id) learnedIds.push(saved.id);
          }

          if (result.autoFixed) {
            await params.onRecordVerifiedErrorFix({
              errorPattern: 'Errore compilazione risolto durante build',
              cause: 'Sintassi o import errato nel codice generato iniziale',
              solution: 'Ciclo auto-correzione guidato da diagnostica compilatore superato.',
              sourceRef: `Auto-fix in "${result.appName || current.meta.name}"`,
            });
          }
        }

        const nextVer = current.meta.currentVersion + 1;
        const doneAt = new Date().toISOString();
        const assistantMsg: BuilderChatMessage = {
          id: `bmsg_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`,
          role: 'assistant',
          text: result.explanation,
          timestamp: doneAt,
          changedFiles: result.changedFiles,
          knowledgeUsedIds: result.knowledgeUsedIds,
          knowledgeLearnedIds: learnedIds,
          toolTraces: result.toolTraces,
          buildSuccess: result.buildResult.success,
          engineSource: result.engineSource,
        };

        const newVersion: AppProjectVersion = {
          id: `ver_${crypto.randomUUID().replace(/-/g, '').slice(0, 10)}`,
          versionNumber: nextVer,
          label: result.changesSummary,
          prompt,
          createdAt: doneAt,
          fileCount: result.mergedFiles.length,
          changedFiles: result.changedFiles,
          buildSuccess: result.buildResult.success,
          filesSnapshot: result.mergedFiles,
          dependenciesSnapshot: current.dependencies,
        };

        const shouldRename =
          result.appName &&
          (current.meta.name === 'Nuova App NOVA' || current.meta.name.startsWith('Nuova App'));

        const nextRecord: AppProjectRecord = {
          ...current,
          config: nextConfig,
          files: result.mergedFiles,
          history: [...current.history, userMsg, assistantMsg],
          versions: [newVersion, ...current.versions].slice(0, 25),
          builds: [result.buildResult, ...current.builds].slice(0, 20),
          toolHistory: [...result.toolTraces.slice().reverse(), ...(current.toolHistory || [])].slice(0, 50),
          meta: {
            ...current.meta,
            name: shouldRename ? result.appName! : current.meta.name,
            appType: result.appType,
            currentVersion: nextVer,
            fileCount: result.mergedFiles.length,
            lastBuildSuccess: result.buildResult.success,
            updatedAt: doneAt,
          },
        };

        if (!nextRecord.files.some((f) => f.path === selectedFilePath)) {
          setSelectedFilePath(
            nextRecord.files.find((f) => f.path === 'src/App.tsx')?.path ||
              nextRecord.files[0]?.path ||
              ''
          );
        }

        await persistProjectState(nextRecord);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Errore durante la creazione dell’app.';
        setBuilderError(msg);
      } finally {
        setIsBuilding(false);
      }
    },
    [isBuilding, params, persistProjectState, selectedFilePath]
  );

  const handleHandoffFromBrain = useCallback(
    async (handoff: BrainToBuilderHandoff) => {
      const fresh = await createProject({
        name:
          handoff.prompt.length > 42
            ? `${handoff.prompt.slice(0, 42).trim()}...`
            : handoff.prompt,
        description: handoff.summaryContext || handoff.prompt,
        appType: handoff.suggestedAppType,
        originFromBrainPrompt: handoff.prompt,
      });

      const enrichedContext = [
        handoff.summaryContext,
        handoff.relatedProjects.length > 0
          ? `Progetti utente correlati: ${handoff.relatedProjects.join(', ')}`
          : '',
        handoff.relatedTasks.length > 0
          ? `Attività correlate: ${handoff.relatedTasks.join(', ')}`
          : '',
      ]
        .filter(Boolean)
        .join('\n');

      await sendBuilderPrompt(handoff.prompt, enrichedContext, fresh);
    },
    [createProject, sendBuilderPrompt]
  );

  const exportZip = useCallback(async () => {
    return await exportAppProjectZip(activeProjectRef.current);
  }, []);

  const setPreviewViewport = useCallback(
    async (viewport: 'mobile' | 'desktop') => {
      const current = activeProjectRef.current;
      const next: AppProjectRecord = {
        ...current,
        config: { ...current.config, previewViewport: viewport },
      };
      await persistProjectState(next);
    },
    [persistProjectState]
  );

  const rerunPreview = useCallback(() => {
    compileAndMount(activeProjectRef.current);
  }, [compileAndMount]);

  return {
    loaded,
    projects,
    activeProject,
    selectedFilePath,
    setSelectedFilePath,
    pipelineSteps,
    isBuilding,
    builderError,
    sandboxHtml,
    previewActive,
    previewNonce,
    consoleLogs,
    runtimeErrors,
    previewReadyDomBytes,
    lastHighlightedKnowledgeIds,
    createProject,
    selectProject,
    deleteProject,
    updateProjectFile,
    createProjectFile,
    renameProjectFile,
    deleteProjectFile,
    searchInActiveProject,
    runWorkspaceTool,
    compileAndRunPreview,
    startPreview,
    stopPreview,
    saveManualVersion,
    restoreVersion,
    applyOfflineVerifiedTemplate,
    sendBuilderPrompt,
    handleHandoffFromBrain,
    exportZip,
    setPreviewViewport,
    rerunPreview,
  };
}
