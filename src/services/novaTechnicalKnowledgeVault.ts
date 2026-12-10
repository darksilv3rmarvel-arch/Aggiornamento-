import type {
  KnowledgeVerificationStatus,
  TechnicalKnowledgeCategory,
  TechnicalKnowledgeEntry,
  TechnicalKnowledgeStore,
} from '../types/appBuilder';
import { ensureScopedDir, readScopedJson, writeScopedJson } from './novaVaultIo';

const KNOWLEDGE_DIR = 'NOVA/technical_knowledge';
const KNOWLEDGE_PATH = 'NOVA/technical_knowledge/knowledge_base.json';

export const TECHNICAL_CATEGORY_LABELS: Record<TechnicalKnowledgeCategory, string> = {
  ai_apis: 'API Intelligenza Artificiale',
  code_generation: 'Generazione & Compilazione Codice',
  js_ts_libraries: 'Librerie JS / TypeScript',
  frontend_frameworks: 'Framework Frontend',
  backend_frameworks: 'Framework Backend & API',
  databases: 'Database & Persistenza',
  cloud_auth: 'Cloud, Firebase & Auth',
  build_deploy: 'Build, PWA & Distribuzione',
  local_patterns: 'Pattern Autonomi Locali',
  debugging_fixes: 'Errori & Soluzioni Verificate',
};

export function createVerifiedInitialTechnicalKnowledge(): TechnicalKnowledgeEntry[] {
  const now = new Date().toISOString();
  return [
    {
      id: 'tk_react_ts_components',
      title: 'React 19 + TypeScript Architettura Multi-File',
      category: 'frontend_frameworks',
      purpose: 'Costruire applicazioni interattive modulari con stato tipizzato, componenti separati e form controllati.',
      capabilities: [
        'Stato locale con useState e useReducer tipizzati',
        'Effetti con cleanup tramite useEffect',
        'Memorizzazione e prestazioni con useMemo e useCallback',
        'Separazione in src/components, src/types.ts e src/utils',
      ],
      usageGuide:
        'Organizzare i tipi in src/types.ts, la logica riutilizzabile in src/utils/, le viste in src/components/ e montare tutto in src/App.tsx con export default.',
      requiredParameters: ['react@^19', 'react-dom@^19', 'TypeScript strict types'],
      limitations: [
        'Ogni input controllato deve avere value + onChange coerenti',
        'Evitare state non serializzabili in strutture da esportare',
      ],
      requiresExternalCredentials: false,
      alternatives: ['HTML5 + Vanilla TypeScript modulare senza JSX per tool ultra-leggeri'],
      integrationPattern:
        'Import relativo tra moduli (./components/..., ./utils/..., ./types) compilabile sia nel bundler locale sandbox che in Vite.',
      localAutonomousAlternative:
        'Compilabile ed eseguibile al 100% in locale nella sandbox NOVA senza alcuna API esterna.',
      examples: `interface TaskItem { id: string; title: string; done: boolean; }\nconst [tasks, setTasks] = useState<TaskItem[]>([]);`,
      knownErrorsAndFixes: [
        {
          id: 'err_missing_key',
          errorPattern: 'Warning/Errore rendering liste senza key univoca',
          cause: 'Uso di .map() su JSX senza attributo key stabile',
          solution: 'Assegnare key={item.id} invece dell’indice dell’array.',
          verifiedCount: 1,
          lastVerifiedAt: now,
        },
      ],
      verifiedProcedures: [
        'Struttura multi-file standard con src/App.tsx, src/types.ts, src/styles.css e componenti dedicati.',
      ],
      sourceRefs: ['package.json (react 19.0.1)', 'Ambiente Sandbox Multi-File NOVA'],
      version: 1,
      verificationStatus: 'verified_in_project',
      verifiedAt: now,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'tk_local_persistence_sandbox',
      title: 'Persistenza Locale Sicura in Sandbox & PWA',
      category: 'databases',
      purpose: 'Salvare i dati delle app generate (spese, attività, clienti) in modo isolato senza accedere alla memoria privata di NOVA.',
      capabilities: [
        'Lettura e scrittura chiave/valore JSON sicura con try/catch',
        'Fallback automatico in memoria quando localStorage è isolato o pieno',
        'Validazione schema all’avvio per evitare crash su dati corrotti',
      ],
      usageGuide:
        'Creare un modulo src/utils/storage.ts con helper loadJson<T>(key, fallback) e saveJson(key, value) con prefisso applicativo univoco.',
      requiredParameters: ['Chiave storage univoca', 'Valore JSON serializzabile'],
      limitations: [
        'La memoria browser ha limiti di quota (~5MB su localStorage)',
        'I dati in sandbox restano isolati dal vault privato di NOVA',
      ],
      requiresExternalCredentials: false,
      alternatives: ['IndexedDB per archivi con migliaia di record o allegati'],
      integrationPattern:
        'Inizializzare useState con lazy initializer (() => loadJson(...)) e sincronizzare in useEffect.',
      localAutonomousAlternative:
        'Funziona completamente offline su Android WebView e Browser tramite Web Storage sandboxato.',
      examples: `export function loadState<T>(key: string, fallback: T): T {\n  try {\n    const raw = localStorage.getItem(key);\n    return raw ? (JSON.parse(raw) as T) : fallback;\n  } catch { return fallback; }\n}`,
      knownErrorsAndFixes: [
        {
          id: 'err_opaque_origin_storage',
          errorPattern: 'SecurityError reading localStorage inside opaque sandbox iframe',
          cause: 'Iframe con sandbox="allow-scripts" privo di origine condivisa',
          solution: 'Usare wrapper try/catch con fallback in-memory o bridge controllato per i dati sandbox.',
          verifiedCount: 1,
          lastVerifiedAt: now,
        },
      ],
      verifiedProcedures: [
        'Storage helper difensivo con try/catch e tipizzazione generica in src/utils/storage.ts.',
      ],
      sourceRefs: ['src/services/novaVaultIo.ts', 'Sandbox Runtime Isolato NOVA'],
      version: 1,
      verificationStatus: 'verified_in_sandbox',
      verifiedAt: now,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'tk_gemini_backend_proxy',
      title: 'Integrazione Gemini API tramite Proxy Backend (@google/genai)',
      category: 'ai_apis',
      purpose: 'Usare modelli Gemini (testo, JSON strutturato, embedding) mantenendo la API key esclusivamente lato server.',
      capabilities: [
        'Generazione testo e streaming SSE (/api/chat)',
        'Output JSON strutturato con Type & responseSchema',
        'Generazione codice strutturata (/api/code/assist)',
        'Embedding semantici (gemini-embedding-2)',
      ],
      usageGuide:
        'Il frontend invia una richiesta HTTP POST al backend (/api/...); solo il server importa GoogleGenAI usando process.env.GEMINI_API_KEY.',
      requiredParameters: ['process.env.GEMINI_API_KEY (lato server)', 'model: gemini-4-hydrogen / gemini-3.1-flash-lite'],
      limitations: [
        'Richiede chiave GEMINI_API_KEY valida e connessione verso il backend NOVA',
        'Soggetto a limiti di quota/rate-limit (429/503) con retry/fallback',
        'Conoscere questa API non autorizza chiamate senza chiave lato server',
      ],
      requiresExternalCredentials: true,
      alternatives: [
        'Template e compilatore locale autonomo per modifiche strutturali e sintattiche offline',
      ],
      integrationPattern:
        'Chiamate fetch(apiUrl("/api/...")) dal client; retry esponenziale e fallback modello lato server.',
      localAutonomousAlternative:
        'Per UI, CRUD, filtri, validazione form, esportazione ZIP e compilazione TS/JSX si usano strumenti locali senza chiamare l’API.',
      examples: `const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });\nconst res = await ai.models.generateContent({ model: 'gemini-4-hydrogen', contents: '...' });`,
      knownErrorsAndFixes: [
        {
          id: 'err_gemini_503',
          errorPattern: '503 UNAVAILABLE / high demand sul modello primario',
          cause: 'Sovraccarico temporaneo del modello gemini-4-hydrogen',
          solution: 'Retry automatico con backoff e fallback su gemini-3.1-flash-lite.',
          verifiedCount: 1,
          lastVerifiedAt: now,
        },
      ],
      verifiedProcedures: [
        'Separazione rigorosa client/server: zero GEMINI_API_KEY nel bundle React.',
      ],
      sourceRefs: ['server.ts', 'src/utils/platform.ts', 'package.json (@google/genai ^3.6.1)'],
      version: 1,
      verificationStatus: 'verified_in_project',
      verifiedAt: now,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'tk_ui_search_crud_dashboard',
      title: 'Pattern UI Gestionale: Ricerca, Filtri, Form CRUD & Mobile Ergonomics',
      category: 'local_patterns',
      purpose: 'Realizzare interfacce gestionali e dashboard moderne usabili sia da smartphone Android che da desktop.',
      capabilities: [
        'Ricerca live case-insensitive multi-campo',
        'Filtri segmentati per stato/categoria',
        'Form di creazione/modifica con validazione esplicita',
        'Target touch >= 44px e layout responsive a griglia',
      ],
      usageGuide:
        'Separare stato lista e stato query/filtro usando useMemo per il calcolo derivato; validare campi obbligatori prima di aggiornare lo stato.',
      requiredParameters: ['Lista tipizzata con id univoco', 'Query ricerca', 'Filtro stato'],
      limitations: [
        'Tabelle larghe su mobile richiedono card compatte o scroll orizzontale controllato',
      ],
      requiresExternalCredentials: false,
      alternatives: ['Vista tabellare desktop combinata con card mobile su breakpoint md:'],
      integrationPattern:
        'Componente barra filtri + griglia metriche tabular-nums + lista/form CRUD.',
      localAutonomousAlternative:
        'Tutto il motore di ricerca, ordinamento, filtri e calcolo totali gira localmente in JavaScript/TypeScript.',
      examples: `const filtered = useMemo(() => items.filter(i => i.title.toLowerCase().includes(q.toLowerCase())), [items, q]);`,
      knownErrorsAndFixes: [],
      verifiedProcedures: [
        'Uso di tabular-nums per importi e conteggi allineati verticalmente.',
      ],
      sourceRefs: ['src/components/ProjectsView.tsx', 'src/components/HomeView.tsx'],
      version: 1,
      verificationStatus: 'verified_in_project',
      verifiedAt: now,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'tk_jszip_export_bundle',
      title: 'Esportazione Progetti Multi-File in ZIP (JSZip + Capacitor Share)',
      category: 'build_deploy',
      purpose: 'Impacchettare tutti i file sorgenti, package.json e configurazioni di un progetto in un archivio .zip scaricabile su Web e Android.',
      capabilities: [
        'Creazione archivio ZIP client-side senza server esterno',
        'Compatibile con Web download e Android Capacitor Directory.Cache + Share',
      ],
      usageGuide:
        'Creare una istanza JSZip(), aggiungere ogni file con zip.file(path, content) e generare Blob con generateAsync({ type: "blob" }), quindi chiamare saveBlobFile.',
      requiredParameters: ['jszip@^3.10.2', 'saveBlobFile da src/utils/platform.ts'],
      limitations: [
        'Archivi molto pesanti (>50 MB) richiedono attenzione alla RAM su smartphone datati',
      ],
      requiresExternalCredentials: false,
      alternatives: ['Esportazione JSON singolo file'],
      integrationPattern:
        'Generazione locale Blob passata a saveBlobFile(blob, `${slug}.zip`).',
      localAutonomousAlternative:
        'Eseguito interamente in locale sul dispositivo tramite JSZip già incluso nel progetto.',
      examples: `const zip = new JSZip();\nfiles.forEach(f => zip.file(f.path, f.content));\nconst blob = await zip.generateAsync({ type: 'blob' });`,
      knownErrorsAndFixes: [],
      verifiedProcedures: [
        'Esportazione ZIP compatibile Android tramite saveBlobFile senza permessi MANAGE_EXTERNAL_STORAGE.',
      ],
      sourceRefs: ['package.json (jszip ^3.10.2)', 'src/utils/platform.ts'],
      version: 1,
      verificationStatus: 'verified_in_project',
      verifiedAt: now,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: 'tk_capacitor_android_limited',
      title: 'Capacitor Android Storage Privato (Modalità LIMITED)',
      category: 'cloud_auth',
      purpose: 'Salvare dati locali persistenti nell’app Android usando esclusivamente la cartella interna riservata all’app.',
      capabilities: [
        'Lettura/scrittura file JSON e binari dentro Directory.Data/NOVA/',
        'Nessun permesso intrusivo (no MANAGE_EXTERNAL_STORAGE)',
      ],
      usageGuide:
        'Normalizzare sempre il percorso relativo bloccando "..", "\\0" e path assoluti esterni prima di chiamare Filesystem.readFile/writeFile con Directory.Data.',
      requiredParameters: ['@capacitor/filesystem@^8', 'Directory.Data'],
      limitations: [
        'I file in Directory.Data sono privati e vengono rimossi se si disinstalla l’app (usare export/backup per portabilità)',
        'Richiede esecuzione su build Android reale per test fisici su dispositivo',
      ],
      requiresExternalCredentials: false,
      alternatives: ['IndexedDB NOVA_PRIVATE_VAULT_DB su ambiente Web/PWA'],
      integrationPattern:
        'Abstraction layer unificato (novaVaultIo.ts) con isNativePlatform().',
      localAutonomousAlternative:
        'Interamente locale su dispositivo senza dipendenze cloud.',
      examples: `await Filesystem.writeFile({ path: 'NOVA/app_projects/index.json', data, directory: Directory.Data, recursive: true, encoding: Encoding.UTF8 });`,
      knownErrorsAndFixes: [],
      verifiedProcedures: [
        'Confinamento rigoroso percorsi con resolveScopedNovaPath prima di ogni operazione I/O.',
      ],
      sourceRefs: ['src/services/novaVaultIo.ts', 'capacitor.config.ts'],
      version: 1,
      verificationStatus: 'verified_in_project',
      verifiedAt: now,
      createdAt: now,
      updatedAt: now,
    },
  ];
}

export async function loadTechnicalKnowledgeStore(): Promise<TechnicalKnowledgeStore> {
  await ensureScopedDir(KNOWLEDGE_DIR);
  const existing = await readScopedJson<TechnicalKnowledgeStore>(KNOWLEDGE_PATH);
  if (existing && Array.isArray(existing.entries) && existing.entries.length > 0) {
    return existing;
  }

  const seeded: TechnicalKnowledgeStore = {
    schemaVersion: 1,
    updatedAt: new Date().toISOString(),
    entries: createVerifiedInitialTechnicalKnowledge(),
  };
  await writeScopedJson(KNOWLEDGE_PATH, seeded);
  return seeded;
}

export async function saveTechnicalKnowledgeStore(
  entries: TechnicalKnowledgeEntry[]
): Promise<TechnicalKnowledgeStore> {
  const store: TechnicalKnowledgeStore = {
    schemaVersion: 1,
    updatedAt: new Date().toISOString(),
    entries,
  };
  await writeScopedJson(KNOWLEDGE_PATH, store);
  return store;
}

export function findRelevantTechnicalKnowledge(
  entries: TechnicalKnowledgeEntry[],
  queryText: string,
  limit = 4
): TechnicalKnowledgeEntry[] {
  const activeEntries = entries.filter((e) => !e.isObsolete);
  const pool = activeEntries.length > 0 ? activeEntries : entries;
  const clean = queryText.toLowerCase().trim();
  if (!clean) return pool.slice(0, limit);

  const tokens = clean
    .split(/[^a-zàèéìòù0-9_+#.-]+/i)
    .filter((t) => t.length >= 2);

  const scored = pool.map((entry) => {
    const haystack = [
      entry.title,
      entry.purpose,
      entry.usageGuide,
      entry.integrationPattern,
      entry.localAutonomousAlternative,
      entry.versionTag || '',
      ...(entry.dependencies || []),
      ...entry.capabilities,
      ...entry.verifiedProcedures,
      ...entry.knownErrorsAndFixes.map((e) => `${e.errorPattern} ${e.solution}`),
    ]
      .join(' ')
      .toLowerCase();

    let score = 0;
    for (const tok of tokens) {
      if (haystack.includes(tok)) score += 2;
      if (entry.title.toLowerCase().includes(tok)) score += 3;
    }
    if (entry.verificationStatus === 'verified_in_sandbox') score += 2.5;
    if (entry.verificationStatus === 'verified_in_project') score += 2;
    if (entry.verificationStatus === 'tested_experimentally') score += 1;
    if (entry.isObsolete) score -= 5;
    return { entry, score };
  });

  const matched = scored
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((s) => s.entry);

  return matched.length > 0 ? matched : pool.slice(0, Math.min(2, limit));
}

export function buildKnowledgeEntry(input: {
  id?: string;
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
  isObsolete?: boolean;
  obsoleteReason?: string;
}): TechnicalKnowledgeEntry {
  const now = new Date().toISOString();
  const status = input.verificationStatus || 'documented_unverified';
  return {
    id: input.id || `tk_${crypto.randomUUID().replace(/-/g, '').slice(0, 12)}`,
    title: input.title.trim(),
    category: input.category,
    purpose: input.purpose.trim(),
    capabilities: (input.capabilities || []).filter(Boolean),
    usageGuide: input.usageGuide.trim(),
    requiredParameters: (input.requiredParameters || []).filter(Boolean),
    limitations: (input.limitations || []).filter(Boolean),
    requiresExternalCredentials: Boolean(input.requiresExternalCredentials),
    alternatives: (input.alternatives || []).filter(Boolean),
    integrationPattern: (input.integrationPattern || '').trim(),
    localAutonomousAlternative: (input.localAutonomousAlternative || '').trim(),
    examples: (input.examples || '').trim(),
    knownErrorsAndFixes: [],
    verifiedProcedures: (input.verifiedProcedures || []).filter(Boolean),
    sourceRefs: (input.sourceRefs || ['Inserimento verificato in NOVA']).filter(Boolean),
    version: 1,
    verificationStatus: status,
    ...(status !== 'documented_unverified' ? { verifiedAt: now } : {}),
    ...(input.versionTag?.trim() ? { versionTag: input.versionTag.trim() } : {}),
    ...(input.documentationUrl?.trim() ? { documentationUrl: input.documentationUrl.trim() } : {}),
    ...(input.dependencies && input.dependencies.length > 0
      ? { dependencies: input.dependencies.filter(Boolean) }
      : {}),
    ...(input.isObsolete ? { isObsolete: true, obsoleteReason: input.obsoleteReason?.trim() } : {}),
    createdAt: now,
    updatedAt: now,
  };
}
