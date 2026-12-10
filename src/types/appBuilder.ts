export type TechnicalKnowledgeCategory =
  | 'ai_apis'
  | 'code_generation'
  | 'js_ts_libraries'
  | 'frontend_frameworks'
  | 'backend_frameworks'
  | 'databases'
  | 'cloud_auth'
  | 'build_deploy'
  | 'local_patterns'
  | 'debugging_fixes';

export type KnowledgeVerificationStatus =
  | 'verified_in_sandbox'
  | 'verified_in_project'
  | 'tested_experimentally'
  | 'documented_unverified';

export interface TechnicalKnownErrorFix {
  id: string;
  errorPattern: string;
  cause: string;
  solution: string;
  verifiedCount: number;
  lastVerifiedAt: string;
}

export interface TechnicalKnowledgeEntry {
  id: string;
  title: string;
  category: TechnicalKnowledgeCategory;
  purpose: string;
  capabilities: string[];
  usageGuide: string;
  requiredParameters: string[];
  limitations: string[];
  requiresExternalCredentials: boolean;
  alternatives: string[];
  integrationPattern: string;
  localAutonomousAlternative: string;
  examples: string;
  knownErrorsAndFixes: TechnicalKnownErrorFix[];
  verifiedProcedures: string[];
  sourceRefs: string[];
  version: number;
  verificationStatus: KnowledgeVerificationStatus;
  verifiedAt?: string;
  isObsolete?: boolean;
  obsoleteReason?: string;
  versionTag?: string;
  documentationUrl?: string;
  dependencies?: string[];
  createdAt: string;
  updatedAt: string;
}

export interface TechnicalKnowledgeStore {
  schemaVersion: 1;
  updatedAt: string;
  entries: TechnicalKnowledgeEntry[];
}

export type AppProjectType =
  | 'react_ts_app'
  | 'web_html_app'
  | 'dashboard'
  | 'gestionale'
  | 'admin_panel'
  | 'website'
  | 'personal_tool'
  | 'pwa_app';

export interface ProjectFileEntry {
  path: string;
  content: string;
  language: 'tsx' | 'ts' | 'jsx' | 'js' | 'css' | 'html' | 'json' | 'md';
  updatedAt: string;
}

export interface BuildDiagnostic {
  severity: 'error' | 'warning';
  file: string;
  line?: number;
  message: string;
  code?: string;
}

export interface SandboxConsoleEntry {
  id: string;
  level: 'log' | 'warn' | 'error' | 'info';
  text: string;
  file?: string;
  timestamp: string;
}

export type BuildPhaseKey =
  | 'understand'
  | 'design'
  | 'architecture'
  | 'files'
  | 'ui'
  | 'features'
  | 'compile'
  | 'preview'
  | 'test'
  | 'fix'
  | 'save';

export interface BuildPipelineStep {
  key: BuildPhaseKey;
  label: string;
  status: 'pending' | 'in_progress' | 'done' | 'error' | 'skipped';
  detail?: string;
}

export type AppBuilderToolName =
  | 'create_file'
  | 'write_file'
  | 'edit_file'
  | 'read_file'
  | 'list_files'
  | 'delete_file'
  | 'rename_file'
  | 'search_in_project'
  | 'run_build'
  | 'run_tests'
  | 'start_preview'
  | 'stop_preview'
  | 'get_console_errors';

export interface ToolExecutionTrace {
  id: string;
  tool: AppBuilderToolName;
  ok: boolean;
  summary: string;
  affectedFiles?: string[];
  detail?: string;
  timestamp: string;
}

export interface AppBuildResult {
  id: string;
  timestamp: string;
  success: boolean;
  compilerEngine: 'client_ts_bundler' | 'builder_service_esbuild';
  compiledFileCount: number;
  durationMs: number;
  diagnostics: BuildDiagnostic[];
  runtimeErrors: string[];
  testChecks: Array<{ name: string; passed: boolean; detail: string }>;
  bundleSizeBytes: number;
  summary: string;
}

export interface AppProjectVersion {
  id: string;
  versionNumber: number;
  label: string;
  prompt?: string;
  createdAt: string;
  fileCount: number;
  changedFiles: string[];
  buildSuccess: boolean;
  filesSnapshot: ProjectFileEntry[];
  dependenciesSnapshot: Record<string, string>;
}

export interface BuilderChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  timestamp: string;
  changedFiles?: string[];
  knowledgeUsedIds?: string[];
  knowledgeLearnedIds?: string[];
  toolTraces?: ToolExecutionTrace[];
  buildSuccess?: boolean;
  engineSource?: string;
}

export interface AppProjectConfig {
  entryPoint: string;
  framework: 'react-ts' | 'html-css-js';
  appType: AppProjectType;
  previewViewport: 'mobile' | 'desktop';
  sandboxSecurityMode: 'strict_opaque_iframe';
}

export interface AppProjectMeta {
  id: string;
  name: string;
  description: string;
  appType: AppProjectType;
  createdAt: string;
  updatedAt: string;
  currentVersion: number;
  fileCount: number;
  lastBuildSuccess: boolean | null;
  originFromBrainPrompt?: string;
}

export interface AppProjectRecord {
  meta: AppProjectMeta;
  config: AppProjectConfig;
  dependencies: Record<string, string>;
  files: ProjectFileEntry[];
  history: BuilderChatMessage[];
  versions: AppProjectVersion[];
  builds: AppBuildResult[];
  toolHistory?: ToolExecutionTrace[];
}

export interface BrainToBuilderHandoff {
  id: string;
  prompt: string;
  summaryContext: string;
  relatedProjects: string[];
  relatedTasks: string[];
  suggestedAppType: AppProjectType;
  requestedAt: string;
}
