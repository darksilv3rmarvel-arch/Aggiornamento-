export type NovaPage =
  | 'home'
  | 'chat'
  | 'app_builder'
  | 'code'
  | 'photo'
  | 'projects'
  | 'memory'
  | 'manager';

export type NovaUserRole = 'MANAGER' | 'USER';
export type NovaAccountStatus = 'active' | 'disabled';

export interface NovaUserAccountRecord {
  uid: string;
  email: string;
  displayName: string;
  role: NovaUserRole;
  status: NovaAccountStatus;
  emailVerified: boolean;
  notes?: string;
  lastLoginAt?: string;
  createdByUid: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface NovaAccountInviteRecord {
  id: string;
  email: string;
  displayName: string;
  intendedRole: NovaUserRole;
  status: 'pending' | 'accepted' | 'revoked';
  invitedByUid: string;
  acceptedByUid?: string;
  notes?: string;
  createdAt?: string;
  updatedAt?: string;
}

export interface NovaGlobalConfig {
  identityName: string;
  personality: string;
  voiceName: VoiceName;
  allowPublicSignup: boolean;
  userCanUseCodePreview: boolean;
  userCanUseBuilderPreview: boolean;
  maintenanceNotice: string;
  updatedByUid?: string;
  updatedAt?: string;
}

export interface NovaSignupPolicy {
  allowPublicSignup: boolean;
  maintenanceNotice: string | null;
}

export type NovaUsageFeature = 'chat' | 'voice' | 'photo' | 'code' | 'memory';

export interface NovaUsageDailyPoint {
  date: string;
  activeUsers: number;
  aiRequests: number;
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
  byFeature: Record<NovaUsageFeature, number>;
}

export interface NovaUsageStatisticsPayload {
  ok: true;
  rangeDays: number;
  generatedAt: string;
  series: NovaUsageDailyPoint[];
  summary: {
    todayActiveUsers: number;
    todayTokens: number;
    todayRequests: number;
    uniqueActiveUsersInRange: number;
    totalAiRequests: number;
    totalPromptTokens: number;
    totalCompletionTokens: number;
    totalTokens: number;
    avgTokensPerRequest: number;
    peakActiveUsersDay: { date: string; activeUsers: number } | null;
    peakTokensDay: { date: string; totalTokens: number } | null;
    byFeature: Record<NovaUsageFeature, number>;
    byModel: Array<{ model: string; tokens: number }>;
  };
}

export type NovaApiEndpointGroup =
  | 'ai'
  | 'auth'
  | 'admin'
  | 'releases'
  | 'github'
  | 'telemetry'
  | 'health';

export type NovaFirestoreCollectionKey =
  | 'users'
  | 'userAccounts'
  | 'admins'
  | 'accountInvites'
  | 'appConfig'
  | 'appMeta'
  | 'adminMeta'
  | 'usageDaily';

export interface NovaMonitoringDailyPoint {
  date: string;
  activeUsers: number;
  apiCalls: number;
  apiErrors4xx: number;
  apiErrors5xx: number;
  avgLatencyMs: number;
  firebaseReads: number;
  firebaseWrites: number;
  firebaseDeletes: number;
  firebaseTotalOps: number;
  byEndpointGroup: Record<NovaApiEndpointGroup, number>;
}

export interface NovaManagerActivityEvent {
  id: string;
  timestamp: string;
  uid?: string | null;
  email?: string | null;
  role?: NovaUserRole | null;
  category: 'api' | 'ai' | 'auth' | 'firebase' | 'admin';
  action: string;
  endpoint?: string | null;
  statusCode?: number | null;
  durationMs?: number | null;
}

export interface NovaManagerMonitoringPayload {
  ok: true;
  rangeDays: number;
  generatedAt: string;
  sparkDailyLimits: {
    reads: number;
    writes: number;
    deletes: number;
  };
  series: NovaMonitoringDailyPoint[];
  summary: {
    todayActiveUsers: number;
    todayApiCalls: number;
    todayApiErrors: number;
    todayAvgLatencyMs: number;
    todayFirebaseReads: number;
    todayFirebaseWrites: number;
    todayFirebaseDeletes: number;
    totalApiCallsInRange: number;
    totalApiErrorsInRange: number;
    avgLatencyMsInRange: number;
    totalFirebaseReadsInRange: number;
    totalFirebaseWritesInRange: number;
    totalFirebaseDeletesInRange: number;
    byEndpointGroup: Record<NovaApiEndpointGroup, number>;
    byFirestoreCollection: Record<NovaFirestoreCollectionKey, number>;
  };
  recentActivities: NovaManagerActivityEvent[];
}

export type CodeLanguage = 'HTML' | 'JavaScript' | 'CSS' | 'Python' | 'JSON';

export type VoiceName = 'Kore' | 'Zephyr' | 'Puck' | 'Charon' | 'Fenrir';

export interface NovaIdentity {
  name: string;
  personality: string;
  voiceName?: VoiceName;
}

export interface NovaMemory {
  id: string;
  text: string;
  date: string;
  category?: string;
  embedding?: number[];
}

export interface RecalledMemory {
  id: string;
  text: string;
  score: number;
  category?: string;
}

export interface NovaProject {
  id?: string;
  name: string;
  description: string;
  status?: 'attivo' | 'in pausa' | 'completato';
  date: string;
}

export interface NovaTask {
  id?: string;
  text: string;
  done: boolean;
  projectId?: string;
}

export interface ChatAttachment {
  id: string;
  name: string;
  mimeType: 'application/pdf' | 'image/png' | 'image/jpeg';
  size: number;
  dataBase64?: string;
  previewUrl?: string;
}

export type ChatModelChoice = 'auto' | 'gemini-4-hydrogen' | 'gemini-3.1-flash-lite';

export interface NovaChatSession {
  id: string;
  title: string;
  startedAt: string;
  lastActivityAt: string;
  pinned?: boolean;
}

export interface NovaMessage {
  id?: string;
  chatId?: string;
  role: 'user' | 'assistant';
  text: string;
  date: string;
  recalledMemories?: RecalledMemory[];
  attachments?: ChatAttachment[];
  modelUsed?: string;
  switchNotice?: string;
  isError?: boolean;
  publishedSlot?: {
    slot: string;
    url: string;
    updatedAt?: string;
  };
}

export interface CodeSnapshot {
  id: string;
  code: string;
  filename: string;
  language: CodeLanguage;
  summary: string;
  date: string;
}

export interface PhotoAdjustments {
  brightness: number; // -100..100
  contrast: number;   // -100..100
  saturation: number; // -100..100
  warmth: number;     // -100..100
  tint: number;       // -100..100
  sepia: number;      // 0..100
  grayscale: number;  // 0..100
  vignette: number;   // 0..100
  sharpen: number;    // 0..100
  blur: number;       // 0..20
  rotate: 0 | 90 | 180 | 270;
  flipH: boolean;
  cropRatio: 'original' | '1:1' | '4:3' | '16:9' | '3:4';
  presetName?: string;
  explanation?: string;
}

export interface NovaBrain {
  version: 1;
  identity: NovaIdentity;
  memories: NovaMemory[];
  projects: NovaProject[];
  tasks: NovaTask[];
  chatSessions?: NovaChatSession[];
  activeChatId?: string;
  conversations: NovaMessage[];
  code: string;
  filename: string;
  language: CodeLanguage;
  codeHistory?: CodeSnapshot[];
  photoRequest: string;
  updatedAt: string;
}

export type NovaVaultAccessMode = 'LIMITED';

export interface NovaLocalPreferences {
  preferredModel: ChatModelChoice;
  autoSpeak: boolean;
  autoSwitchOn503: boolean;
  dictationLanguage: string;
  updatedAt: string;
}

export interface NovaLocalWorkNote {
  id: string;
  title: string;
  content: string;
  category: string;
  createdAt: string;
  updatedAt: string;
  cloudSynced: false;
}

export interface NovaSavedFileEntry {
  id: string;
  name: string;
  relativePath: string; // Strictly inside NOVA/files/...
  mimeType: string;
  size: number;
  encoding: 'utf8' | 'base64';
  source: 'code_lab' | 'photo_lab' | 'chat' | 'manual';
  createdAt: string;
  updatedAt: string;
}

export interface NovaSyncSettings {
  accessMode: NovaVaultAccessMode;
  migrationStatus: 'pending_approval' | 'approved' | 'completed';
  syncCoreBrainToFirebase: boolean;
  syncProjectsTasksToFirebase: boolean;
  syncChatHistoryToFirebase: false;
  syncLocalPreferencesToFirebase: false;
  syncLocalWorkNotesToFirebase: false;
  syncPrivateFilesToFirebase: false;
  lastPreMigrationBackupAt?: string;
  updatedAt: string;
}

export interface NovaVaultStatus {
  initialized: boolean;
  driver: 'android_private_data' | 'web_indexeddb' | 'web_localstorage';
  rootFolderName: 'NOVA';
  accessMode: NovaVaultAccessMode;
  totalBytes: number;
  lastSyncedToVaultAt: string | null;
  lastError: string | null;
  storageWarning?: string | null;
  reconciliationSummary?: string | null;
}

export interface NovaBackupVerificationSummary {
  exportedAt: string;
  chatSessionsCount: number;
  messagesCount: number;
  attachmentRefsCount: number;
  workNotesCount: number;
  savedFilesCount: number;
  memoriesCount: number;
  projectsCount: number;
  tasksCount: number;
  codeLength: number;
  hasIdentity: boolean;
  hasLocalPreferences: boolean;
}

export interface NovaVaultExportPackage {
  packageType: 'NOVA_PRIVATE_VAULT_BACKUP';
  packageVersion: 2;
  exportedAt: string;
  accessMode: NovaVaultAccessMode;
  localUserData: {
    chatSessions: NovaChatSession[];
    conversations: NovaMessage[];
    activeChatId?: string;
    localPreferences: NovaLocalPreferences;
    workNotes: NovaLocalWorkNote[];
    savedFiles: Array<NovaSavedFileEntry & { data: string }>;
  };
  coreBrainKnowledge: {
    identity: NovaIdentity;
    memories: NovaMemory[];
    projects: NovaProject[];
    tasks: NovaTask[];
    code: string;
    filename: string;
    language: CodeLanguage;
    codeHistory?: CodeSnapshot[];
    photoRequest: string;
  };
  syncSettings: NovaSyncSettings;
}

export type NovaStorageProfile = 'authenticated' | 'guest';

export interface NovaGuestAttachmentEntry {
  id: string;
  name: string;
  relativePath: string; // Strictly inside NOVA/GUEST/ATTACHMENTS/...
  mimeType: string;
  size: number;
  encoding: 'utf8' | 'base64';
  source: 'photo_lab' | 'chat' | 'manual';
  createdAt: string;
  updatedAt: string;
}

export interface NovaGuestVaultStatus {
  initialized: boolean;
  driver: 'android_private_data' | 'web_indexeddb';
  rootFolderName: 'NOVA/GUEST';
  totalBytes: number;
  lastSavedAt: string | null;
  lastError: string | null;
}


