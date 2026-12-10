export type ToolConnectionStatus =
  | 'connected_local'
  | 'connected_backend'
  | 'requires_service_start'
  | 'requires_credentials'
  | 'requires_mcp_bridge';

export type ToolRegistryCategory =
  | 'workspace_dev'
  | 'local_nova'
  | 'nova_backend'
  | 'external_api'
  | 'mcp_bridge';

export interface NovaToolSpec {
  id: string;
  name: string;
  category: ToolRegistryCategory;
  description: string;
  capabilities: string[];
  functions: string[];
  parameters: string[];
  permissions: string;
  authRequirements: string;
  limitations: string[];
  connectionStatus: ToolConnectionStatus;
  isMcpCompatible: boolean;
  mcpNotes: string;
  requiresUserConfirmationForMutation: boolean;
}

export const NOVA_TOOL_REGISTRY: NovaToolSpec[] = [
  {
    id: 'tool_workspace_files_build',
    name: 'Strumenti Progetto CREA LA MIA APP',
    category: 'workspace_dev',
    description:
      'Suite completa di gestione file, ricerca codice, patch incrementale, compilazione TS/JSX, test statici e controllo anteprima isolata.',
    capabilities: [
      'Lettura, creazione, scrittura e modifica mirata (edit_file) di file del progetto',
      'Rinominazione, eliminazione e ricerca full-text nel progetto attivo',
      'Compilazione, test statici, avvio/arresto anteprima e lettura errori console',
    ],
    functions: [
      'create_file',
      'write_file',
      'edit_file',
      'read_file',
      'list_files',
      'delete_file',
      'rename_file',
      'search_in_project',
      'run_build',
      'run_tests',
      'start_preview',
      'stop_preview',
      'get_console_errors',
    ],
    parameters: ['path / oldPath / newPath', 'content / searchText / replaceText', 'query'],
    permissions: 'Confinato rigorosamente dentro NOVA/app_projects/{id}/. Accesso al sistema host bloccato.',
    authRequirements: 'Nessuna credenziale esterna richiesta (100% locale).',
    limitations: [
      'Non può installare pacchetti npm arbitrari dal browser offline; per npm reali serve builder-service.ts',
    ],
    connectionStatus: 'connected_local',
    isMcpCompatible: true,
    mcpNotes:
      'Schema dei 13 tool compatibile 1:1 con JSON-RPC tool definitions MCP (filesystem + build tools confinati).',
    requiresUserConfirmationForMutation: false,
  },
  {
    id: 'tool_universal_chat_memory',
    name: 'Memoria Universale & Conoscenza Tecnica',
    category: 'local_nova',
    description:
      'Indicizzazione locale incrementale cross-chat (decisioni, soluzioni, snippet, collegamenti progetti) e archivio tecnico versionato.',
    capabilities: [
      'Ricerca intelligente su tutte le conversazioni non escluse con citazione chat/data',
      'Esclusione singole chat e rimozione conoscenze derivate alla cancellazione',
      'Distinzione stato verifica (sandbox, progetto, sperimentale, non verificata, obsoleta)',
    ],
    functions: [
      'searchUniversalChatMemory',
      'reconstructProjectTimeline',
      'toggleChatExclusion',
      'findRelevantTechnicalKnowledge',
    ],
    parameters: ['query', 'chatId', 'projectFilter', 'verificationStatus'],
    permissions: 'Solo locale in Directory.Data/NOVA/ o IndexedDB NOVA_PRIVATE_VAULT_DB. Zero sync Firebase delle chat.',
    authRequirements: 'Nessuna credenziale esterna.',
    limitations: ['Nessun export massivo dell’archivio verso server esterni; inviati solo snippet pertinenti'],
    connectionStatus: 'connected_local',
    isMcpCompatible: true,
    mcpNotes: 'Esponibile in futuro come MCP Resource/Tool locale in sola lettura.',
    requiresUserConfirmationForMutation: false,
  },
  {
    id: 'tool_nova_ai_backend',
    name: 'Server Proxy AI NOVA (/api/*)',
    category: 'nova_backend',
    description:
      'Proxy backend sicuro su server.ts per Gemini Chat SSE (con function calling publish_app_to_slot), analisi codice, analisi foto, TTS voce, dettatura (/ws/transcribe, /api/voice/transcribe), slot test (/api/publish, /slots/:slot) e Live WebSocket.',
    capabilities: [
      'Ragionamento e streaming SSE su gemini-4-hydrogen / gemini-3.1-flash-lite',
      'Pubblicazione istantanea web app mobile-first su slot fisso (/api/publish -> /slots/:slot) via tool publish_app_to_slot',
      'Dettatura vocale ibrida (Live Transcribe, chunking VAD con pre-roll e fallback /api/voice/transcribe)',
      'Embedding semantici gemini-embedding-2, fallback automatico su picco 503 e verifica APK (/api/release/android)',
    ],
    functions: [
      '/api/chat',
      'publish_app_to_slot',
      '/api/publish',
      '/slots/:slot',
      '/api/code/assist',
      '/api/photo/analyze',
      '/api/voice/tts',
      '/api/voice/transcribe',
      '/ws/transcribe',
      '/api/memories/embed',
      '/ws/live',
    ],
    parameters: ['message', 'history', 'memories (top-K)', 'preferredModel', 'slot / html_code'],
    permissions: 'Solo richieste autorizzate dal client e slot slug confinati; nessuna esecuzione shell arbitraria.',
    authRequirements: 'GEMINI_API_KEY configurata esclusivamente lato server in process.env.',
    limitations: [
      'Richiede connessione al backend NOVA e chiave GEMINI_API_KEY valida nel server',
    ],
    connectionStatus: 'connected_backend',
    isMcpCompatible: false,
    mcpNotes: 'Endpoint REST/WS nativi di NOVA.',
    requiresUserConfirmationForMutation: false,
  },
  {
    id: 'tool_separated_builder_service',
    name: 'Builder Service Node & esbuild Separato',
    category: 'nova_backend',
    description:
      'Microservizio separato (builder-service.ts sulla porta 3005) per compilazione TypeScript/JSX reale con esbuild e generazione strutturata.',
    capabilities: [
      'Compilazione bundle reale con esbuild in directory temporanea confinata (cleanup automatico)',
      'Generazione/aggiornamento multi-file isolata dal cervello personale',
    ],
    functions: ['/api/builder/health', '/api/builder/generate', '/api/builder/compile'],
    parameters: ['files[]', 'entryPoint', 'prompt', 'technicalKnowledge[]'],
    permissions: 'Directory temporanea os.tmpdir() eliminata in finally; zero accesso a chat private o Firebase.',
    authRequirements: 'Avvio locale o remoto di builder-service.ts + GEMINI_API_KEY server-side per /generate.',
    limitations: [
      'Richiede avvio manuale del processo Node separato (npm run builder:dev) oppure backend configurato.',
    ],
    connectionStatus: 'requires_service_start',
    isMcpCompatible: true,
    mcpNotes: 'Può agire da runner build/test backend dietro gateway autenticato.',
    requiresUserConfirmationForMutation: false,
  },
  {
    id: 'tool_github_connector',
    name: 'Connettore GitHub API (Repository & Release)',
    category: 'external_api',
    description:
      'Integrazione per leggere repository, workflow GitHub Actions e release APK, o proporre commit/PR tramite token lato server.',
    capabilities: [
      'Lettura release APK pubbliche (/api/release/android già attiva)',
      'Estensibile server-side a creazione branch, issue e PR su autorizzazione esplicita',
    ],
    functions: ['GET /api/release/android', 'list_repo_files (server-side)', 'create_pull_request (richiede token)'],
    parameters: ['owner', 'repo', 'branch', 'token (solo server)'],
    permissions: 'Operazioni di scrittura bloccate finché non esiste token server-side e conferma utente.',
    authRequirements: 'GITHUB_TOKEN lato server (mai salvato in app Android o client React).',
    limitations: [
      'Attualmente attiva solo la lettura release APK; scritture su repository non ancora abilitate senza configurazione token.',
    ],
    connectionStatus: 'requires_credentials',
    isMcpCompatible: true,
    mcpNotes: 'Compatibile con server MCP GitHub ufficiale tramite proxy HTTP/SSE autenticato lato server.',
    requiresUserConfirmationForMutation: true,
  },
  {
    id: 'tool_remote_databases',
    name: 'Database Remoti (Firestore / PostgreSQL)',
    category: 'external_api',
    description:
      'Accesso controllato a Firestore (già attivo solo per identità, ricordi, progetti e attività) o database SQL esterni tramite backend.',
    capabilities: [
      'Sync selettiva Firestore di identità, ricordi, progetti, attività e codice (chat escluse per privacy)',
      'Query parametrizzate su DB esterni solo se configurate con API backend dedicate',
    ],
    functions: ['useFirebaseSync (sync selettiva)', 'query_remote_db (non configurato senza backend SQL)'],
    parameters: ['userUid', 'collection', 'query (parametrizzata)'],
    permissions: 'Le chat private non vengono mai sincronizzate automaticamente su Firestore.',
    authRequirements: 'Firebase Auth Google (per Firestore) oppure DATABASE_URL server-side per SQL esterno.',
    limitations: [
      'Nessun database PostgreSQL/Cloud SQL esterno è attualmente collegato al progetto.',
    ],
    connectionStatus: 'requires_credentials',
    isMcpCompatible: true,
    mcpNotes: 'Compatibile con MCP Postgres/Firestore servers esclusivamente attraverso proxy server-side.',
    requiresUserConfirmationForMutation: true,
  },
  {
    id: 'tool_mcp_bridge',
    name: 'Ponte MCP (Model Context Protocol)',
    category: 'mcp_bridge',
    description:
      'Valutazione architetturale e registro predisposto per collegare server MCP esterni (documentazione web, Playwright browser, Notion, filesystem remoti).',
    capabilities: [
      'Catalogazione standardizzata di tool, schemi parametri, permessi e limiti',
      'Separazione netta tra tool locali sicuri e tool remoti che richiedono server bridge',
    ],
    functions: ['mcp/tools/list (richiede bridge)', 'mcp/tools/call (richiede bridge e conferma utente)'],
    parameters: ['serverUrl (HTTPS/WSS)', 'toolName', 'arguments'],
    permissions: 'Mai consentita esecuzione diretta non confermata di mutazioni o comandi esterni.',
    authRequirements: 'Endpoint HTTPS/SSE o WSS MCP remoto + Bearer token gestito sul server.',
    limitations: [
      'Browser, PWA e Capacitor Android NON possono avviare processi MCP stdio locali sul telefono: serve un bridge server HTTPS/SSE.',
    ],
    connectionStatus: 'requires_mcp_bridge',
    isMcpCompatible: true,
    mcpNotes:
      'Architettura pronta: collegando un proxy MCP HTTP/SSE su server.ts o host remoto autenticato, NOVA può mappare immediatamente tool e parametri.',
    requiresUserConfirmationForMutation: true,
  },
];

export const TOOL_STATUS_LABELS: Record<ToolConnectionStatus, string> = {
  connected_local: 'Attivo in locale',
  connected_backend: 'Attivo via server NOVA',
  requires_service_start: 'Richiede avvio servizio locale',
  requires_credentials: 'Non connesso (credenziali server richieste)',
  requires_mcp_bridge: 'Predisposto (richiede bridge MCP remoto)',
};

export interface BuilderRuntimeCapabilitiesComparison {
  runtimeName: string;
  status: 'active' | 'optional_backend' | 'evaluated_not_installed';
  pros: string;
  constraints: string;
}

export const SANDBOX_RUNTIME_ARCHITECTURES: BuilderRuntimeCapabilitiesComparison[] = [
  {
    runtimeName: 'Sandbox CSP Iframe + Compilatore TS/JSX Locale (Attiva)',
    status: 'active',
    pros: 'Funziona su Web, PWA e Capacitor Android anche completamente offline; avvio istantaneo, zero dipendenze pesanti, isolamento opaque-origin con connect-src none.',
    constraints: 'Non esegue server Node completi né librerie npm native complesse non incluse nel runtime sandbox.',
  },
  {
    runtimeName: 'NOVA Builder Service (builder-service.ts + esbuild)',
    status: 'optional_backend',
    pros: 'Esegue vera compilazione bundle esbuild su Node.js in cartella temporanea isolata separata dal cervello privato.',
    constraints: 'Richiede esecuzione su host Node (npm run builder:dev); non gira direttamente dentro Android offline.',
  },
  {
    runtimeName: 'WebContainers / Sandpack (Valutate)',
    status: 'evaluated_not_installed',
    pros: 'WebContainers esegue Node.js nel browser via WASM; Sandpack usa bundler cloud.',
    constraints: 'WebContainers richiede header COOP/COEP e SharedArrayBuffer incompatibili con WebView Android Capacitor; Sandpack dipende da CDN esterne contrarie ai vincoli offline/privacy.',
  },
];

export function buildTruthfulToolCapabilitySummary(): string {
  return NOVA_TOOL_REGISTRY.map(
    (t) =>
      `- ${t.name} [${TOOL_STATUS_LABELS[t.connectionStatus]}]: ${t.functions.slice(0, 6).join(', ')}. Limite: ${t.limitations[0] || 'nessuno'}`
  ).join('\n');
}

export async function probeBuilderServiceHealth(baseUrl: string): Promise<{ reachable: boolean; detail: string }> {
  try {
    const resp = await fetch(`${baseUrl.replace(/\/+$/, '')}/api/builder/health`);
    if (!resp.ok) {
      return { reachable: false, detail: `HTTP ${resp.status}` };
    }
    const data = await resp.json();
    return {
      reachable: Boolean(data?.ok),
      detail: data?.hasApiKey
        ? 'Builder Service isolato raggiungibile (esbuild + Gemini pronti).'
        : 'Builder Service raggiungibile solo per compilazione esbuild (GEMINI_API_KEY assente).',
    };
  } catch {
    return {
      reachable: false,
      detail: 'Builder Service separato non avviato (modalità sandbox locale attiva).',
    };
  }
}
