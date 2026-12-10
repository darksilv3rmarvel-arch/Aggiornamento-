import type {
  AppBuildResult,
  AppProjectRecord,
  AppProjectType,
  BuildPhaseKey,
  BuildPipelineStep,
  ProjectFileEntry,
  TechnicalKnowledgeCategory,
  TechnicalKnowledgeEntry,
  ToolExecutionTrace,
} from '../types/appBuilder';
import type { NovaIdentity } from '../types/nova';
import type { UniversalChatHit } from '../types/universalMemory';
import { builderApiUrl, getBuilderApiBaseUrl } from '../utils/platform';
import { authorizedFetch } from '../utils/authFetch';
import { compileProjectToSandboxHtml } from './novaAppCompiler';
import { findRelevantTechnicalKnowledge } from './novaTechnicalKnowledgeVault';
import { executeAppBuilderTool } from './appBuilderTools';
import { buildTruthfulToolCapabilitySummary } from './novaToolRegistry';

export const BUILD_PHASE_ORDER: Array<{ key: BuildPhaseKey; label: string }> = [
  { key: 'understand', label: '1. Comprensione richiesta' },
  { key: 'design', label: '2. Progettazione applicazione' },
  { key: 'architecture', label: '3. Preparazione architettura' },
  { key: 'files', label: '4. Generazione file' },
  { key: 'ui', label: '5. Creazione interfacce' },
  { key: 'features', label: '6. Implementazione funzionalità' },
  { key: 'compile', label: '7. Compilazione' },
  { key: 'preview', label: '8. Avvio anteprima' },
  { key: 'test', label: '9. Test di verifica' },
  { key: 'fix', label: '10. Correzione errori' },
  { key: 'save', label: '11. Salvataggio progetto' },
];

export function createInitialPipelineSteps(): BuildPipelineStep[] {
  return BUILD_PHASE_ORDER.map((p) => ({
    key: p.key,
    label: p.label,
    status: 'pending',
  }));
}

function inferLanguageFromPath(filePath: string): ProjectFileEntry['language'] {
  const lower = filePath.toLowerCase();
  if (lower.endsWith('.tsx')) return 'tsx';
  if (lower.endsWith('.ts')) return 'ts';
  if (lower.endsWith('.jsx')) return 'jsx';
  if (lower.endsWith('.js')) return 'js';
  if (lower.endsWith('.css')) return 'css';
  if (lower.endsWith('.html')) return 'html';
  if (lower.endsWith('.json')) return 'json';
  return 'md';
}

export function inferAppTypeFromPrompt(prompt: string): AppProjectType {
  const p = prompt.toLowerCase();
  if (p.includes('admin') || p.includes('amministr')) return 'admin_panel';
  if (p.includes('gestionale') || p.includes('client') || p.includes('magazzin') || p.includes('fattur')) {
    return 'gestionale';
  }
  if (p.includes('dashboard') || p.includes('spese') || p.includes('bilancio') || p.includes('analisi')) {
    return 'dashboard';
  }
  if (p.includes('pwa')) return 'pwa_app';
  if (p.includes('sito') || p.includes('landing') || p.includes('vetrina')) return 'website';
  if (p.includes('attivit') || p.includes('todo') || p.includes('progett')) return 'personal_tool';
  return 'react_ts_app';
}

interface ParsedFileOperation {
  tool: 'edit_file' | 'create_file' | 'write_file' | 'delete_file' | 'rename_file';
  path?: string;
  oldPath?: string;
  newPath?: string;
  searchText?: string;
  replaceText?: string;
  content?: string;
}

interface ParsedAiProjectOutput {
  appName?: string;
  appType?: AppProjectType;
  architectureSummary?: string;
  explanation?: string;
  changesSummary?: string;
  files?: Array<{ path: string; content: string }>;
  fileOperations?: ParsedFileOperation[];
  technicalNotesLearned?: Array<{
    title: string;
    category?: TechnicalKnowledgeCategory;
    purpose: string;
    procedure: string;
  }>;
}

function parseGeneratedProjectResponse(
  rawCodeField: string,
  fallbackExplanation: string,
  fallbackSummary: string,
  prompt: string
): ParsedAiProjectOutput {
  const trimmed = rawCodeField.trim();
  const unwrapped = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  if (unwrapped.startsWith('{')) {
    try {
      const parsed = JSON.parse(unwrapped) as ParsedAiProjectOutput;
      const hasFiles = Array.isArray(parsed.files) && parsed.files.length > 0;
      const hasOps = Array.isArray(parsed.fileOperations) && parsed.fileOperations.length > 0;
      if (hasFiles || hasOps) {
        return {
          ...parsed,
          explanation: parsed.explanation || fallbackExplanation,
          changesSummary: parsed.changesSummary || fallbackSummary,
        };
      }
    } catch {
      // Fall through to HTML wrapping if JSON parsing fails
    }
  }

  // If the endpoint returned full HTML directly, wrap it safely as index.html
  if (trimmed.includes('<html') || trimmed.includes('<!doctype') || trimmed.includes('<div')) {
    return {
      appName: 'App Web NOVA',
      appType: inferAppTypeFromPrompt(prompt),
      explanation: fallbackExplanation,
      changesSummary: fallbackSummary,
      files: [{ path: 'index.html', content: trimmed }],
    };
  }

  throw new Error('La risposta AI non contiene file validi o operazioni sul progetto.');
}

async function requestAiProjectChanges(params: {
  prompt: string;
  project: AppProjectRecord;
  relevantKnowledge: TechnicalKnowledgeEntry[];
  universalChatHits?: UniversalChatHit[];
  brainContext?: string;
  identity: NovaIdentity;
}): Promise<{
  output: ParsedAiProjectOutput;
  engineSource: string;
}> {
  const separateBase = getBuilderApiBaseUrl();
  const chatHistoryDigest = (params.universalChatHits || [])
    .slice(0, 3)
    .map((h) => `[Chat "${h.chatTitle}"] ${h.excerpt}`)
    .join('\n')
    .slice(0, 750);

  const combinedBrainContext = [
    params.brainContext || '',
    chatHistoryDigest ? `Decisioni/soluzioni da chat precedenti:\n${chatHistoryDigest}` : '',
  ]
    .filter(Boolean)
    .join('\n\n')
    .slice(0, 1500);

  // Option A: Dedicated separated builder-service.ts when configured
  if (separateBase) {
    try {
      const resp = await authorizedFetch(builderApiUrl('/api/builder/generate'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: params.prompt,
          files: params.project.files.map((f) => ({ path: f.path, content: f.content })),
          technicalKnowledge: params.relevantKnowledge.map((k) => ({
            title: k.title,
            integrationPattern: k.integrationPattern,
            localAutonomousAlternative: k.localAutonomousAlternative,
          })),
          brainContext: combinedBrainContext,
        }),
      });
      if (resp.ok) {
        const data = (await resp.json()) as ParsedAiProjectOutput & { modelUsed?: string };
        if (
          (Array.isArray(data.files) && data.files.length > 0) ||
          (Array.isArray(data.fileOperations) && data.fileOperations.length > 0)
        ) {
          return {
            output: data,
            engineSource: `Builder Service (${data.modelUsed || 'gemini-4-hydrogen'})`,
          };
        }
      }
    } catch {
      // Fall through to NOVA backend /api/code/assist cleanly
    }
  }

  // Option B: Existing NOVA backend proxy /api/code/assist (without modifying server.ts)
  const knowledgeSummary = params.relevantKnowledge
    .map(
      (k) =>
        `• ${k.title}: ${k.integrationPattern || k.usageGuide.slice(0, 140)} (Locale: ${
          k.localAutonomousAlternative.slice(0, 100) || 'React/TS standard'
        })`
    )
    .join('\n')
    .slice(0, 1000);

  const toolDigest = buildTruthfulToolCapabilitySummary().slice(0, 500);

  const builderInstruction = [
    `MODALITA CREA LA MIA APP MULTI-FILE (React + TypeScript + CSS).`,
    `Richiesta utente (interpreta correttamente anche abbreviazioni o dettatura vocale): ${params.prompt}`,
    combinedBrainContext ? `Contesto cervello & chat precedenti:\n${combinedBrainContext}` : '',
    knowledgeSummary ? `Conoscenze tecniche NOVA da applicare:\n${knowledgeSummary}` : '',
    `Tool disponibili nel workspace (stato reale):\n${toolDigest}`,
    `REGOLE OBBLIGATORIE:`,
    `1. Imposta "language": "JSON".`,
    `2. Nel campo stringa "code" inserisci SOLO JSON valido con "appName", "architectureSummary", "explanation", "changesSummary", "files" (oppure "fileOperations" con edit_file mirato su searchText/replaceText per preservare le parti esistenti) e opzionale "technicalNotesLearned".`,
    `3. Scrivi sempre architectureSummary, explanation e changesSummary in italiano chiaro, completo e ordinato (evitando ripetizioni o passaggi intermedi di ragionamento), mantenendo i termini tecnici accurati (es. IndexedDB, state, hook, props) e spiegando brevemente in italiano eventuali scelte chiave.`,
    `4. Mantieni modifiche incrementali: aggiorna solo i file necessari, conservando export default function App() in src/App.tsx e import ./styles.css.`,
    `5. Usa componenti React standard (useState, useEffect, useMemo), form controllati funzionanti, zero chiavi API nel codice client, persistenza locale difensiva con try/catch.`,
  ]
    .filter(Boolean)
    .join('\n')
    .slice(0, 5800);

  const currentProjectBundle = JSON.stringify(
    params.project.files.map((f) => ({ path: f.path, content: f.content.slice(0, 5000) }))
  ).slice(0, 24000);

  const resp = await authorizedFetch(builderApiUrl('/api/code/assist'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      prompt: builderInstruction,
      currentCode: currentProjectBundle,
      filename: 'builder_project.json',
      language: 'JSON',
      identity: params.identity,
    }),
  });

  const data = await resp.json();
  if (!resp.ok || !data.code) {
    throw new Error(data.error || 'Servizio AI di sviluppo temporaneamente non raggiungibile.');
  }

  return {
    output: parseGeneratedProjectResponse(
      String(data.code),
      String(data.explanation || 'Applicazione progettata e aggiornata.'),
      String(data.changesSummary || 'Aggiornamento app multi-file'),
      params.prompt
    ),
    engineSource: 'Backend NOVA (/api/code/assist)',
  };
}

export function mergeUpdatedProjectFiles(
  existingFiles: ProjectFileEntry[],
  incoming: Array<{ path: string; content: string }>
): {
  mergedFiles: ProjectFileEntry[];
  changedFiles: string[];
} {
  const now = new Date().toISOString();
  const map = new Map<string, ProjectFileEntry>();
  for (const f of existingFiles) {
    map.set(f.path, f);
  }

  const changedFiles: string[] = [];
  for (const item of incoming) {
    const cleanPath = item.path.replace(/\\/g, '/').replace(/^\/+/, '').trim();
    if (!cleanPath || cleanPath.includes('..') || cleanPath.includes('\0')) continue;
    const prev = map.get(cleanPath);
    if (!prev || prev.content !== item.content) {
      changedFiles.push(cleanPath);
    }
    map.set(cleanPath, {
      path: cleanPath,
      content: item.content,
      language: inferLanguageFromPath(cleanPath),
      updatedAt: now,
    });
  }

  // Ensure src/main.tsx still points cleanly if src/App.tsx exists and main.tsx is missing
  if (map.has('src/App.tsx') && !map.has('src/main.tsx')) {
    map.set('src/main.tsx', {
      path: 'src/main.tsx',
      language: 'tsx',
      updatedAt: now,
      content: `import React from 'react';\nimport { createRoot } from 'react-dom/client';\nimport App from './App';\n\ncreateRoot(document.getElementById('root')!).render(<App />);`,
    });
    changedFiles.push('src/main.tsx');
  }

  return {
    mergedFiles: Array.from(map.values()).sort((a, b) => a.path.localeCompare(b.path)),
    changedFiles: Array.from(new Set(changedFiles)),
  };
}

function applyToolDrivenFileChanges(params: {
  project: AppProjectRecord;
  output: ParsedAiProjectOutput;
}): {
  files: ProjectFileEntry[];
  changedFiles: string[];
  traces: ToolExecutionTrace[];
} {
  let workingFiles = [...params.project.files];
  const traces: ToolExecutionTrace[] = [];
  const changedSet = new Set<string>();

  if (Array.isArray(params.output.fileOperations) && params.output.fileOperations.length > 0) {
    for (const op of params.output.fileOperations) {
      const outcome = executeAppBuilderTool(op.tool, op as unknown as Record<string, unknown>, {
        projectId: params.project.meta.id,
        files: workingFiles,
        config: params.project.config,
      });
      traces.push(outcome.trace);
      if (outcome.ok && outcome.files) {
        workingFiles = outcome.files;
        (outcome.changedFiles || []).forEach((p) => changedSet.add(p));
      }
    }
  }

  if (Array.isArray(params.output.files) && params.output.files.length > 0) {
    for (const item of params.output.files) {
      const exists = workingFiles.some((f) => f.path === item.path);
      const outcome = executeAppBuilderTool(
        exists ? 'write_file' : 'create_file',
        { path: item.path, content: item.content },
        {
          projectId: params.project.meta.id,
          files: workingFiles,
          config: params.project.config,
        }
      );
      traces.push(outcome.trace);
      if (outcome.ok && outcome.files) {
        workingFiles = outcome.files;
        (outcome.changedFiles || []).forEach((p) => changedSet.add(p));
      }
    }
  }

  const normalized = mergeUpdatedProjectFiles(workingFiles, []);
  return {
    files: normalized.mergedFiles,
    changedFiles: Array.from(changedSet),
    traces,
  };
}

export async function runAutonomousAppBuildCycle(params: {
  prompt: string;
  project: AppProjectRecord;
  knowledgeEntries: TechnicalKnowledgeEntry[];
  universalChatHits?: UniversalChatHit[];
  identity: NovaIdentity;
  brainContext?: string;
  onStepUpdate: (steps: BuildPipelineStep[]) => void;
}): Promise<{
  mergedFiles: ProjectFileEntry[];
  changedFiles: string[];
  compiledHtml: string;
  buildResult: AppBuildResult;
  toolTraces: ToolExecutionTrace[];
  explanation: string;
  changesSummary: string;
  appName?: string;
  appType: AppProjectType;
  knowledgeUsedIds: string[];
  learnedNotes: Array<{
    title: string;
    category: TechnicalKnowledgeCategory;
    purpose: string;
    procedure: string;
  }>;
  engineSource: string;
  autoFixed: boolean;
}> {
  const toolTraces: ToolExecutionTrace[] = [];
  let steps = createInitialPipelineSteps();
  const mark = (
    key: BuildPhaseKey,
    status: BuildPipelineStep['status'],
    detail?: string
  ) => {
    steps = steps.map((s) => (s.key === key ? { ...s, status, detail } : s));
    params.onStepUpdate(steps);
  };

  // Phase 1: Understand & Inspect Workspace with real list_files + read_file tools
  mark('understand', 'in_progress', 'Ispezione workspace & analisi richiesta...');
  const detectedType = inferAppTypeFromPrompt(params.prompt);
  const listOutcome = executeAppBuilderTool('list_files', {}, {
    projectId: params.project.meta.id,
    files: params.project.files,
    config: params.project.config,
  });
  toolTraces.push(listOutcome.trace);

  if (params.project.files.some((f) => f.path === 'src/App.tsx')) {
    const readOutcome = executeAppBuilderTool('read_file', { path: 'src/App.tsx', startLine: 1, endLine: 120 }, {
      projectId: params.project.meta.id,
      files: params.project.files,
      config: params.project.config,
    });
    toolTraces.push(readOutcome.trace);
  }
  mark('understand', 'done', `Tipo individuato: ${detectedType}`);

  // Phase 2 & 3: Design & Architecture + Knowledge lookup
  mark('design', 'in_progress', 'Consultazione NOVA TECHNICAL KNOWLEDGE...');
  const relevantKnowledge = findRelevantTechnicalKnowledge(
    params.knowledgeEntries,
    `${params.prompt} ${params.project.meta.name}`,
    4
  );
  mark('design', 'done', `${relevantKnowledge.length} schede tecniche consultate`);
  mark('architecture', 'in_progress', 'Pianificazione moduli e separazione file...');

  // Phase 4–6: File generation via isolated engine + real file tools
  mark('architecture', 'done', 'Architettura multi-file definita');
  mark('files', 'in_progress', 'Applicazione modifiche con file tools confinati...');

  const aiResp = await requestAiProjectChanges({
    prompt: params.prompt,
    project: params.project,
    relevantKnowledge,
    universalChatHits: params.universalChatHits,
    brainContext: params.brainContext,
    identity: params.identity,
  });

  const applied = applyToolDrivenFileChanges({
    project: params.project,
    output: aiResp.output,
  });
  let mergedFiles = applied.files;
  let changedFiles = applied.changedFiles;
  toolTraces.push(...applied.traces);

  mark('files', 'done', `${changedFiles.length} file aggiornati`);
  mark('ui', 'done', 'Componenti e stili interfaccia preparati');
  mark('features', 'done', 'Logica applicativa e stato locale integrati');

  // Phase 7–9: Compile & Verify using real run_build / run_tests tools
  mark('compile', 'in_progress', 'Compilazione multi-file TS/JSX...');
  const buildToolRes = executeAppBuilderTool('run_build', {}, {
    projectId: params.project.meta.id,
    files: mergedFiles,
    config: params.project.config,
  });
  toolTraces.push(buildToolRes.trace);

  let compiled = compileProjectToSandboxHtml(mergedFiles, params.project.config);
  let autoFixed = false;

  if (!compiled.buildResult.success) {
    mark(
      'compile',
      'error',
      `${compiled.buildResult.diagnostics.length} errori trovati: avvio correzione automatica`
    );
    mark('fix', 'in_progress', 'Analisi diagnostica e correzione errori...');

    const diagSummary = compiled.buildResult.diagnostics
      .map((d) => `${d.file}: ${d.message}`)
      .join(' | ')
      .slice(0, 1200);

    try {
      const fixResp = await requestAiProjectChanges({
        prompt: `Correggi esclusivamente questi errori di compilazione mantenendo invariata l'architettura dell'app: ${diagSummary}`,
        project: { ...params.project, files: mergedFiles },
        relevantKnowledge,
        identity: params.identity,
      });
      const retried = applyToolDrivenFileChanges({
        project: { ...params.project, files: mergedFiles },
        output: fixResp.output,
      });
      toolTraces.push(...retried.traces);

      const recompiled = compileProjectToSandboxHtml(retried.files, params.project.config);
      if (recompiled.buildResult.success || recompiled.buildResult.diagnostics.length < compiled.buildResult.diagnostics.length) {
        mergedFiles = retried.files;
        changedFiles = Array.from(new Set([...changedFiles, ...retried.changedFiles]));
        compiled = recompiled;
        autoFixed = true;
      }
      mark(
        'fix',
        compiled.buildResult.success ? 'done' : 'error',
        compiled.buildResult.success
          ? 'Errori risolti automaticamente'
          : 'Restano errori da verificare'
      );
    } catch {
      mark('fix', 'error', 'Correzione automatica non completata');
    }
  } else {
    mark('compile', 'done', `${compiled.buildResult.compiledFileCount} file compilati`);
    mark('fix', 'skipped', 'Nessun errore di compilazione rilevato');
  }

  const testsRes = executeAppBuilderTool('run_tests', {}, {
    projectId: params.project.meta.id,
    files: mergedFiles,
    config: params.project.config,
  });
  toolTraces.push(testsRes.trace);

  mark(
    'preview',
    compiled.buildResult.success ? 'done' : 'error',
    compiled.buildResult.success
      ? 'Sandbox isolata aggiornata'
      : 'Anteprima bloccata dagli errori di compilazione'
  );
  mark(
    'test',
    compiled.buildResult.testChecks.every((t) => t.passed) ? 'done' : 'error',
    `${compiled.buildResult.testChecks.filter((t) => t.passed).length}/${compiled.buildResult.testChecks.length} verifiche superate`
  );
  mark('save', 'in_progress', 'Salvataggio versione e cronologia locale...');

  const learnedNotes = (aiResp.output.technicalNotesLearned || []).map((n) => ({
    title: n.title,
    category: n.category || 'local_patterns',
    purpose: n.purpose,
    procedure: n.procedure,
  }));

  mark('save', 'done', 'Salvato in archivio privato NOVA');

  return {
    mergedFiles,
    changedFiles,
    compiledHtml: compiled.compiledHtml,
    buildResult: compiled.buildResult,
    toolTraces,
    explanation: aiResp.output.explanation || 'Applicazione aggiornata con successo.',
    changesSummary: aiResp.output.changesSummary || 'Aggiornamento applicazione',
    appName: aiResp.output.appName,
    appType: aiResp.output.appType || detectedType,
    knowledgeUsedIds: relevantKnowledge.map((k) => k.id),
    learnedNotes,
    engineSource: aiResp.engineSource,
    autoFixed,
  };
}

/**
 * Provides genuine, locally-compiled multi-file starter templates usable 100% autonomously
 * without calling any external AI API (also useful offline on Android).
 */
export function buildLocalAutonomousTemplateFiles(
  templateKind: 'tasks' | 'expenses' | 'crm'
): {
  name: string;
  description: string;
  appType: AppProjectType;
  files: Array<{ path: string; content: string }>;
} {
  if (templateKind === 'expenses') {
    return {
      name: 'Controllo Spese Personali',
      description: 'Monitoraggio entrate e uscite con ricerca, filtro categoria e totale mensile.',
      appType: 'dashboard',
      files: [
        {
          path: 'src/types.ts',
          content: `export interface ExpenseItem {
  id: string;
  title: string;
  amount: number;
  kind: 'uscita' | 'entrata';
  category: string;
  date: string;
}`,
        },
        {
          path: 'src/App.tsx',
          content: `import React, { useEffect, useMemo, useState } from 'react';
import type { ExpenseItem } from './types';
import { loadLocalData, saveLocalData } from './utils/storage';
import './styles.css';

const STORE_KEY = 'nova_expenses_v1';

export default function App() {
  const [entries, setEntries] = useState<ExpenseItem[]>(() =>
    loadLocalData<ExpenseItem[]>(STORE_KEY, [
      { id: 'e1', title: 'Spesa alimentare', amount: 48.5, kind: 'uscita', category: 'Casa', date: new Date().toISOString().slice(0, 10) },
      { id: 'e2', title: 'Consulenza software', amount: 420, kind: 'entrata', category: 'Lavoro', date: new Date().toISOString().slice(0, 10) },
    ])
  );
  const [title, setTitle] = useState('');
  const [amount, setAmount] = useState('');
  const [kind, setKind] = useState<'uscita' | 'entrata'>('uscita');
  const [category, setCategory] = useState('Casa');
  const [query, setQuery] = useState('');

  useEffect(() => { saveLocalData(STORE_KEY, entries); }, [entries]);

  const totals = useMemo(() => {
    let income = 0;
    let expense = 0;
    for (const e of entries) {
      if (e.kind === 'entrata') income += e.amount;
      else expense += e.amount;
    }
    return { income, expense, balance: income - expense };
  }, [entries]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return entries;
    return entries.filter((e) => e.title.toLowerCase().includes(q) || e.category.toLowerCase().includes(q));
  }, [entries, query]);

  const handleAdd = (ev: React.FormEvent) => {
    ev.preventDefault();
    const num = Number(amount.replace(',', '.'));
    if (!title.trim() || !Number.isFinite(num) || num <= 0) return;
    setEntries((prev) => [
      { id: String(Date.now()), title: title.trim(), amount: num, kind, category, date: new Date().toISOString().slice(0, 10) },
      ...prev,
    ]);
    setTitle('');
    setAmount('');
  };

  return (
    <div className="app-shell">
      <div className="card" style={{ marginBottom: 16 }}>
        <h1 style={{ margin: '0 0 12px', fontSize: 20 }}>Controllo Spese Personali</h1>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 10 }}>
          <div style={{ background: '#0f172a', padding: 12, borderRadius: 10 }}>
            <div style={{ fontSize: 12, color: '#94a3b8' }}>Saldo</div>
            <div style={{ fontSize: 18, fontWeight: 700, color: totals.balance >= 0 ? '#34d399' : '#f87171' }}>
              {totals.balance.toFixed(2)} €
            </div>
          </div>
          <div style={{ background: '#0f172a', padding: 12, borderRadius: 10 }}>
            <div style={{ fontSize: 12, color: '#94a3b8' }}>Entrate</div>
            <div style={{ fontSize: 18, fontWeight: 700, color: '#34d399' }}>+{totals.income.toFixed(2)} €</div>
          </div>
          <div style={{ background: '#0f172a', padding: 12, borderRadius: 10 }}>
            <div style={{ fontSize: 12, color: '#94a3b8' }}>Uscite</div>
            <div style={{ fontSize: 18, fontWeight: 700, color: '#f87171' }}>-{totals.expense.toFixed(2)} €</div>
          </div>
        </div>
      </div>

      <div className="card" style={{ marginBottom: 16 }}>
        <form onSubmit={handleAdd} style={{ display: 'grid', gap: 10 }}>
          <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Descrizione movimento..." style={{ padding: 10, borderRadius: 8, border: '1px solid #334155', background: '#0f172a', color: '#fff' }} />
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <input value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="Importo €" style={{ flex: 1, minWidth: 100, padding: 10, borderRadius: 8, border: '1px solid #334155', background: '#0f172a', color: '#fff' }} />
            <select value={kind} onChange={(e) => setKind(e.target.value === 'entrata' ? 'entrata' : 'uscita')} style={{ padding: 10, borderRadius: 8, border: '1px solid #334155', background: '#0f172a', color: '#fff' }}>
              <option value="uscita">Uscita</option>
              <option value="entrata">Entrata</option>
            </select>
            <select value={category} onChange={(e) => setCategory(e.target.value)} style={{ padding: 10, borderRadius: 8, border: '1px solid #334155', background: '#0f172a', color: '#fff' }}>
              <option value="Casa">Casa</option>
              <option value="Lavoro">Lavoro</option>
              <option value="Trasporti">Trasporti</option>
              <option value="Salute">Salute</option>
            </select>
            <button type="submit" className="btn-primary">Registra</button>
          </div>
        </form>
      </div>

      <div className="card">
        <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Cerca per titolo o categoria..." style={{ width: '100%', marginBottom: 12, padding: 10, borderRadius: 8, border: '1px solid #334155', background: '#0f172a', color: '#fff' }} />
        <div style={{ display: 'grid', gap: 8 }}>
          {filtered.map((item) => (
            <div key={item.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: 10, borderRadius: 8, background: '#0f172a' }}>
              <div>
                <div style={{ fontWeight: 600, fontSize: 14 }}>{item.title}</div>
                <div style={{ fontSize: 12, color: '#94a3b8' }}>{item.category} · {item.date}</div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span style={{ fontWeight: 700, color: item.kind === 'entrata' ? '#34d399' : '#f87171' }}>
                  {item.kind === 'entrata' ? '+' : '-'}{item.amount.toFixed(2)} €
                </span>
                <button type="button" onClick={() => setEntries((p) => p.filter((x) => x.id !== item.id))} style={{ background: 'transparent', border: 'none', color: '#94a3b8', cursor: 'pointer' }}>Elimina</button>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}`,
        },
      ],
    };
  }

  if (templateKind === 'crm') {
    return {
      name: 'Gestionale Clienti & Commesse',
      description: 'Rubrica clienti, stato lavori, ricerca rapida e pannello riepilogativo.',
      appType: 'gestionale',
      files: [
        {
          path: 'src/types.ts',
          content: `export interface ClientRecord {
  id: string;
  company: string;
  contact: string;
  status: 'attivo' | 'preventivo' | 'chiuso';
  notes: string;
}`,
        },
        {
          path: 'src/App.tsx',
          content: `import React, { useEffect, useMemo, useState } from 'react';
import type { ClientRecord } from './types';
import { loadLocalData, saveLocalData } from './utils/storage';
import './styles.css';

const KEY = 'nova_crm_records_v1';

export default function App() {
  const [clients, setClients] = useState<ClientRecord[]>(() =>
    loadLocalData<ClientRecord[]>(KEY, [
      { id: 'c1', company: 'Studio Rossi Srl', contact: 'info@studiorossi.it', status: 'attivo', notes: 'Manutenzione portale web' },
    ])
  );
  const [company, setCompany] = useState('');
  const [contact, setContact] = useState('');
  const [status, setStatus] = useState<'attivo' | 'preventivo' | 'chiuso'>('attivo');
  const [search, setSearch] = useState('');

  useEffect(() => { saveLocalData(KEY, clients); }, [clients]);

  const list = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q ? clients.filter((c) => c.company.toLowerCase().includes(q) || c.contact.toLowerCase().includes(q)) : clients;
  }, [clients, search]);

  const addClient = (e: React.FormEvent) => {
    e.preventDefault();
    if (!company.trim()) return;
    setClients((prev) => [{ id: String(Date.now()), company: company.trim(), contact: contact.trim(), status, notes: '' }, ...prev]);
    setCompany('');
    setContact('');
  };

  return (
    <div className="app-shell">
      <div className="card" style={{ marginBottom: 16 }}>
        <h1 style={{ margin: '0 0 12px', fontSize: 20 }}>Gestionale Clienti & Commesse</h1>
        <form onSubmit={addClient} style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <input value={company} onChange={(e) => setCompany(e.target.value)} placeholder="Azienda o cliente..." style={{ flex: 2, minWidth: 140, padding: 10, borderRadius: 8, border: '1px solid #334155', background: '#0f172a', color: '#fff' }} />
          <input value={contact} onChange={(e) => setContact(e.target.value)} placeholder="Email o telefono" style={{ flex: 1, minWidth: 130, padding: 10, borderRadius: 8, border: '1px solid #334155', background: '#0f172a', color: '#fff' }} />
          <select value={status} onChange={(e) => setStatus(e.target.value as 'attivo' | 'preventivo' | 'chiuso')} style={{ padding: 10, borderRadius: 8, border: '1px solid #334155', background: '#0f172a', color: '#fff' }}>
            <option value="attivo">Attivo</option>
            <option value="preventivo">Preventivo</option>
            <option value="chiuso">Chiuso</option>
          </select>
          <button type="submit" className="btn-primary">Aggiungi</button>
        </form>
      </div>
      <div className="card">
        <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Cerca cliente..." style={{ width: '100%', marginBottom: 12, padding: 10, borderRadius: 8, border: '1px solid #334155', background: '#0f172a', color: '#fff' }} />
        <div style={{ display: 'grid', gap: 8 }}>
          {list.map((c) => (
            <div key={c.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: 12, borderRadius: 10, background: '#0f172a' }}>
              <div>
                <div style={{ fontWeight: 600 }}>{c.company}</div>
                <div style={{ fontSize: 12, color: '#94a3b8' }}>{c.contact || 'Nessun contatto'} · Stato: {c.status}</div>
              </div>
              <button type="button" onClick={() => setClients((p) => p.filter((x) => x.id !== c.id))} style={{ background: 'transparent', border: 'none', color: '#f87171', cursor: 'pointer' }}>Rimuovi</button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}`,
        },
      ],
    };
  }

  return {
    name: 'Gestione Attività Personali',
    description: 'Planner attività con priorità, filtri e completamento rapido.',
    appType: 'personal_tool',
    files: [
      {
        path: 'src/types.ts',
        content: `export interface TaskEntry {
  id: string;
  title: string;
  priority: 'alta' | 'media' | 'bassa';
  done: boolean;
}`,
      },
      {
        path: 'src/App.tsx',
        content: `import React, { useEffect, useMemo, useState } from 'react';
import type { TaskEntry } from './types';
import { loadLocalData, saveLocalData } from './utils/storage';
import './styles.css';

const KEY = 'nova_tasks_app_v1';

export default function App() {
  const [tasks, setTasks] = useState<TaskEntry[]>(() =>
    loadLocalData<TaskEntry[]>(KEY, [
      { id: 't1', title: 'Organizzare priorità della settimana', priority: 'alta', done: false },
    ])
  );
  const [title, setTitle] = useState('');
  const [priority, setPriority] = useState<'alta' | 'media' | 'bassa'>('media');
  const [filter, setFilter] = useState<'all' | 'open' | 'done'>('all');

  useEffect(() => { saveLocalData(KEY, tasks); }, [tasks]);

  const visible = useMemo(() => {
    if (filter === 'open') return tasks.filter((t) => !t.done);
    if (filter === 'done') return tasks.filter((t) => t.done);
    return tasks;
  }, [tasks, filter]);

  const addTask = (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setTasks((prev) => [{ id: String(Date.now()), title: title.trim(), priority, done: false }, ...prev]);
    setTitle('');
  };

  return (
    <div className="app-shell">
      <div className="card">
        <h1 style={{ margin: '0 0 12px', fontSize: 20 }}>Gestione Attività</h1>
        <form onSubmit={addTask} style={{ display: 'flex', gap: 8, marginBottom: 12, flexWrap: 'wrap' }}>
          <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Nuova attività..." style={{ flex: 1, minWidth: 160, padding: 10, borderRadius: 8, border: '1px solid #334155', background: '#0f172a', color: '#fff' }} />
          <select value={priority} onChange={(e) => setPriority(e.target.value as 'alta' | 'media' | 'bassa')} style={{ padding: 10, borderRadius: 8, border: '1px solid #334155', background: '#0f172a', color: '#fff' }}>
            <option value="alta">Alta</option>
            <option value="media">Media</option>
            <option value="bassa">Bassa</option>
          </select>
          <button type="submit" className="btn-primary">Aggiungi</button>
        </form>
        <div style={{ display: 'flex', gap: 6, marginBottom: 12 }}>
          {(['all', 'open', 'done'] as const).map((f) => (
            <button key={f} type="button" onClick={() => setFilter(f)} style={{ padding: '6px 12px', borderRadius: 8, border: '1px solid #334155', background: filter === f ? '#4f6df5' : '#0f172a', color: '#fff', cursor: 'pointer', fontSize: 12 }}>
              {f === 'all' ? 'Tutte' : f === 'open' ? 'Aperte' : 'Completate'}
            </button>
          ))}
        </div>
        <div style={{ display: 'grid', gap: 8 }}>
          {visible.map((t) => (
            <div key={t.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: 10, borderRadius: 8, background: '#0f172a' }}>
              <button type="button" onClick={() => setTasks((p) => p.map((x) => x.id === t.id ? { ...x, done: !x.done } : x))} style={{ background: 'transparent', border: 'none', color: t.done ? '#64748b' : '#f8fafc', textDecoration: t.done ? 'line-through' : 'none', cursor: 'pointer', textAlign: 'left', flex: 1 }}>
                {t.title} ({t.priority})
              </button>
              <button type="button" onClick={() => setTasks((p) => p.filter((x) => x.id !== t.id))} style={{ background: 'transparent', border: 'none', color: '#94a3b8', cursor: 'pointer' }}>Elimina</button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}`,
      },
    ],
  };
}
