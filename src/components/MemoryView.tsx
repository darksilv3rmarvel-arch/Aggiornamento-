import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Brain,
  Check,
  Cloud,
  CloudDownload,
  Download,
  FilePlus2,
  FolderLock,
  HardDrive,
  Loader2,
  Lock,
  LogIn,
  LogOut,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import type { CloudSyncStatus } from '../hooks/useFirebaseSync';
import { FIREBASE_PROJECT_ID } from '../firebase';
import type {
  NovaBackupVerificationSummary,
  NovaBrain,
  NovaGuestAttachmentEntry,
  NovaGuestVaultStatus,
  NovaIdentity,
  NovaLocalPreferences,
  NovaLocalWorkNote,
  NovaSavedFileEntry,
  NovaSyncSettings,
  NovaVaultStatus,
  VoiceName,
} from '../types/nova';
import { formatCloudBytes } from '../utils/cloudWeight';
import type {
  KnowledgeVerificationStatus,
  TechnicalKnowledgeCategory,
  TechnicalKnowledgeEntry,
} from '../types/appBuilder';
import type {
  DerivedChatKnowledgeNote,
  ProjectCrossChatTimeline,
  UniversalChatHit,
  UniversalChatIndexEntry,
} from '../types/universalMemory';
import { TechnicalKnowledgePanel } from './TechnicalKnowledgePanel';
import { UniversalMemoryPanel } from './UniversalMemoryPanel';

interface CloudSyncProps {
  user: User | null;
  authReady: boolean;
  syncStatus: CloudSyncStatus;
  lastSyncedAt: string | null;
  cloudError: string | null;
  onSignIn: () => Promise<void>;
  onSignOut: () => Promise<void>;
  onSyncNow: () => Promise<void>;
  onPullFromCloud: () => Promise<void>;
}

interface PrivateVaultProps {
  vaultStatus: NovaVaultStatus;
  localPreferences: NovaLocalPreferences;
  workNotes: NovaLocalWorkNote[];
  savedFiles: NovaSavedFileEntry[];
  syncSettings: NovaSyncSettings;
  onAddWorkNote: (title: string, content: string, category?: string) => Promise<void>;
  onDeleteWorkNote: (id: string) => Promise<void>;
  onSaveUserFile: (params: {
    name: string;
    mimeType: string;
    data: string;
    encoding: 'utf8' | 'base64';
    source: NovaSavedFileEntry['source'];
  }) => Promise<unknown>;
  onDeleteUserFile: (id: string) => Promise<void>;
  onExportUserFile: (entry: NovaSavedFileEntry) => Promise<boolean>;
  onExportPreMigrationBackup: () => Promise<NovaBackupVerificationSummary>;
  onRestorePreMigrationBackup: (
    rawText: string
  ) => Promise<{ ok: boolean; error?: string; summary?: NovaBackupVerificationSummary }>;
}

interface GuestVaultProps {
  status: NovaGuestVaultStatus;
  attachments: NovaGuestAttachmentEntry[];
  onSaveAttachment: (input: {
    name: string;
    data: string;
    encoding: 'utf8' | 'base64';
    mimeType: string;
    source: 'photo_lab' | 'chat' | 'manual';
  }) => Promise<unknown>;
  onRemoveAttachment: (attachmentId: string) => Promise<void>;
  onExportAttachment: (entry: NovaGuestAttachmentEntry) => Promise<void>;
  onExportArchive: () => Promise<void>;
  onClearAllGuestData: () => Promise<void>;
}

interface MemoryViewProps {
  isManager?: boolean;
  isGuest?: boolean;
  onSwitchToManager?: () => void;
  guestVault?: GuestVaultProps;
  brain: NovaBrain;
  initialSearchQuery?: string;
  cloudSync: CloudSyncProps;
  privateVault: PrivateVaultProps;
  onUpdateIdentity: (identity: NovaIdentity) => void;
  onAddMemory: (text: string, category?: string) => Promise<unknown>;
  onDeleteMemory: (id: string) => void;
  onExportJson: () => void;
  onImportJson: (raw: string) => { ok: boolean; error?: string };
  technicalKnowledge?: {
    entries: TechnicalKnowledgeEntry[];
    loaded: boolean;
    onAddEntry: (input: {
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
    }) => Promise<unknown>;
    onUpdateEntry: (
      id: string,
      patch: Partial<Omit<TechnicalKnowledgeEntry, 'id' | 'createdAt' | 'version'>>
    ) => Promise<void>;
    onDeleteEntry: (id: string) => Promise<void>;
    onResetBaseline: () => Promise<void>;
  };
  universalMemory?: {
    loaded: boolean;
    entries: UniversalChatIndexEntry[];
    excludedChatIds: string[];
    derivedNotes: DerivedChatKnowledgeNote[];
    onSearchChats: (
      query: string,
      opts?: { excludeChatId?: string; limit?: number; projectFilter?: string }
    ) => UniversalChatHit[];
    onGetProjectTimeline: (projectName: string, projectDescription?: string) => ProjectCrossChatTimeline;
    onToggleChatExclusion: (chatId: string) => Promise<void>;
    onUpdateDerivedNote: (noteId: string, text: string) => Promise<void>;
    onMarkNotePromoted: (noteId: string, technicalId: string) => Promise<void>;
    onDeleteDerivedNote: (noteId: string) => Promise<void>;
  };
  onJumpToChat?: (chatId: string) => void;
}

const CATEGORIES = ['Personale', 'Preferenze', 'Lavoro', 'Progetti', 'Obiettivi', 'Contesto'];

export const MemoryView: React.FC<MemoryViewProps> = ({
  isManager = false,
  isGuest = false,
  onSwitchToManager,
  guestVault,
  brain,
  initialSearchQuery = '',
  cloudSync,
  privateVault,
  onUpdateIdentity,
  onAddMemory,
  onDeleteMemory,
  onExportJson,
  onImportJson,
  technicalKnowledge,
  universalMemory,
  onJumpToChat,
}) => {
  const [name, setName] = useState(brain.identity.name);
  const [personality, setPersonality] = useState(brain.identity.personality);
  const [voiceName, setVoiceName] = useState<VoiceName>(brain.identity.voiceName || 'Kore');
  const [identitySaved, setIdentitySaved] = useState(false);

  const [newMemory, setNewMemory] = useState('');
  const [category, setCategory] = useState('Personale');
  const [searchQuery, setSearchQuery] = useState(initialSearchQuery);
  const [isSavingMemory, setIsSavingMemory] = useState(false);

  const [workTitle, setWorkTitle] = useState('');
  const [workContent, setWorkContent] = useState('');
  const [newFileTitle, setNewFileTitle] = useState('');
  const [newFileBody, setNewFileBody] = useState('');
  const [showCreateFileBox, setShowCreateFileBox] = useState(false);
  const [pendingBackupRaw, setPendingBackupRaw] = useState<string | null>(null);
  const [vaultMessage, setVaultMessage] = useState<{ text: string; isError?: boolean } | null>(null);

  useEffect(() => {
    setName(brain.identity.name);
    setPersonality(brain.identity.personality);
    setVoiceName(brain.identity.voiceName || 'Kore');
  }, [brain.identity.name, brain.identity.personality, brain.identity.voiceName]);

  useEffect(() => {
    if (initialSearchQuery) {
      setSearchQuery(initialSearchQuery);
    }
  }, [initialSearchQuery]);

  const [pendingImportRaw, setPendingImportRaw] = useState<string | null>(null);
  const [syncMessage, setSyncMessage] = useState<{ text: string; isError?: boolean } | null>(null);
  const [confirmClearGuestOpen, setConfirmClearGuestOpen] = useState(false);
  const [isClearingGuest, setIsClearingGuest] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const vaultBackupInputRef = useRef<HTMLInputElement | null>(null);
  const privateFileUploadRef = useRef<HTMLInputElement | null>(null);
  const guestAttachmentInputRef = useRef<HTMLInputElement | null>(null);

  const handleSaveIdentity = (e: React.FormEvent) => {
    e.preventDefault();
    if (!isManager) return;
    onUpdateIdentity({ name, personality, voiceName });
    setIdentitySaved(true);
    setTimeout(() => setIdentitySaved(false), 2500);
  };

  const handleRemember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newMemory.trim() || isSavingMemory) return;
    setIsSavingMemory(true);
    await onAddMemory(newMemory, category);
    setNewMemory('');
    setIsSavingMemory(false);
  };

  const handleFileSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setPendingImportRaw(reader.result);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const confirmImport = () => {
    if (!pendingImportRaw) return;
    const res = onImportJson(pendingImportRaw);
    setPendingImportRaw(null);
    if (res.ok) {
      setSyncMessage({ text: 'Memoria importata correttamente sul dispositivo.' });
    } else {
      setSyncMessage({ text: res.error || 'File non valido.', isError: true });
    }
  };

  const handleBackupFileSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setPendingBackupRaw(reader.result);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const confirmBackupRestore = async () => {
    if (!pendingBackupRaw) return;
    try {
      const res = await privateVault.onRestorePreMigrationBackup(pendingBackupRaw);
      setPendingBackupRaw(null);
      if (res.ok) {
        const s = res.summary;
        setVaultMessage({
          text: s
            ? `Ripristino completo verificato nella cartella privata NOVA (${s.chatSessionsCount} chat, ${s.messagesCount} messaggi, ${s.attachmentRefsCount} riferimenti allegati, ${s.workNotesCount} appunti, ${s.savedFilesCount} file, ${s.memoriesCount} ricordi, ${s.projectsCount} progetti, ${s.tasksCount} attività).`
            : 'Ripristino completo nella cartella privata NOVA completato (chat, preferenze, note lavoro e file).',
        });
      } else {
        setVaultMessage({ text: res.error || 'Backup non valido.', isError: true });
      }
    } catch (err) {
      setPendingBackupRaw(null);
      setVaultMessage({
        text: err instanceof Error ? err.message : 'Errore durante il ripristino del backup.',
        isError: true,
      });
    }
  };

  const handleAddWorkNoteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!workTitle.trim() && !workContent.trim()) return;
    await privateVault.onAddWorkNote(workTitle, workContent, 'Lavoro riservato');
    setWorkTitle('');
    setWorkContent('');
    setVaultMessage({ text: 'Informazione di lavoro salvata solo localmente in NOVA (esclusa dal cloud).' });
  };

  const handleCreatePrivateTextFile = async (e: React.FormEvent) => {
    e.preventDefault();
    const rawName = newFileTitle.trim() || `nota_${new Date().toISOString().slice(0, 10)}.txt`;
    const finalName = rawName.includes('.') ? rawName : `${rawName}.txt`;
    await privateVault.onSaveUserFile({
      name: finalName,
      mimeType: 'text/plain;charset=utf-8',
      data: newFileBody,
      encoding: 'utf8',
      source: 'manual',
    });
    setNewFileTitle('');
    setNewFileBody('');
    setShowCreateFileBox(false);
    setVaultMessage({ text: `File "${finalName}" salvato nella cartella privata NOVA/files/.` });
  };

  const handleUploadIntoPrivateFolder = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const comma = result.indexOf(',');
      const b64 = comma >= 0 ? result.slice(comma + 1) : '';
      if (!b64) return;
      await privateVault.onSaveUserFile({
        name: file.name,
        mimeType: file.type || 'application/octet-stream',
        data: b64,
        encoding: 'base64',
        source: 'manual',
      });
      setVaultMessage({ text: `File "${file.name}" copiato in NOVA/files/ (solo locale).` });
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleUploadGuestAttachment = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !guestVault) return;
    const reader = new FileReader();
    reader.onload = async () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const comma = result.indexOf(',');
      const b64 = comma >= 0 ? result.slice(comma + 1) : '';
      if (!b64) return;
      await guestVault.onSaveAttachment({
        name: file.name,
        mimeType: file.type || 'application/octet-stream',
        data: b64,
        encoding: 'base64',
        source: 'manual',
      });
      setVaultMessage({
        text: `Allegato "${file.name}" salvato solo localmente in NOVA/GUEST/ATTACHMENTS/.`,
      });
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleConfirmClearGuest = async () => {
    if (!guestVault || isClearingGuest) return;
    setIsClearingGuest(true);
    try {
      await guestVault.onClearAllGuestData();
      setConfirmClearGuestOpen(false);
      setVaultMessage({
        text: 'Archivio locale ospite (NOVA/GUEST/) cancellato completamente su questo dispositivo.',
      });
    } catch (err) {
      setVaultMessage({
        text:
          err instanceof Error
            ? err.message
            : 'Impossibile cancellare l’archivio locale ospite.',
        isError: true,
      });
    } finally {
      setIsClearingGuest(false);
    }
  };

  const filteredMemories = brain.memories.filter((m) => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      m.text.toLowerCase().includes(q) ||
      (m.category || '').toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-semibold text-[#EDF1FA]">
          {isManager
            ? 'Identità & Memoria intelligente'
            : isGuest
              ? 'Memoria & Archivio Utente Prova'
              : 'Memoria & Archivio Personale'}
        </h2>
        <p className="mt-1 text-sm text-[#9BAAC4]">
          {isManager
            ? 'Configura il carattere di NOVA, gestisci i ricordi indicizzati semanticamente ed esporta il tuo archivio completo.'
            : isGuest
              ? 'I tuoi ricordi, le chat, i progetti e le preferenze sono salvati su Firebase sotto il tuo UID anonimo e in locale in NOVA/GUEST/.'
              : 'Gestisci i tuoi ricordi indicizzati semanticamente, le note private locali e la sincronizzazione del tuo account.'}
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Identity (Manager-only) & Archive Column */}
        <div className="lg:col-span-5 space-y-6">
          {!isGuest && isManager && (
            <section className="rounded-2xl border border-white/10 bg-[#121826] p-5 sm:p-6">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-lg font-semibold text-[#EDF1FA]">Identità di NOVA</h3>
              </div>
            <form onSubmit={handleSaveIdentity} className="mt-4 space-y-3.5">
              <div>
                <label htmlFor="id-name" className="block text-xs text-[#9BAAC4] mb-1">
                  Nome assistente
                </label>
                <input
                  id="id-name"
                  type="text"
                  readOnly={!isManager}
                  disabled={!isManager}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="min-h-[44px] w-full rounded-xl border border-white/12 bg-[#0E1420] px-3.5 py-2 text-sm text-[#EDF1FA] focus:border-[#4F6DF5] focus:outline-none disabled:opacity-70"
                />
              </div>

              <div>
                <label htmlFor="id-personality" className="block text-xs text-[#9BAAC4] mb-1">
                  Personalità e stile di risposta
                </label>
                <textarea
                  id="id-personality"
                  rows={3}
                  readOnly={!isManager}
                  disabled={!isManager}
                  value={personality}
                  onChange={(e) => setPersonality(e.target.value)}
                  className="w-full rounded-xl border border-white/12 bg-[#0E1420] p-3.5 text-sm text-[#EDF1FA] focus:border-[#4F6DF5] focus:outline-none disabled:opacity-70"
                />
              </div>

              <div>
                <label htmlFor="id-voice" className="block text-xs text-[#9BAAC4] mb-1">
                  Voce predefinita
                </label>
                <select
                  id="id-voice"
                  disabled={!isManager}
                  value={voiceName}
                  onChange={(e) => setVoiceName(e.target.value as VoiceName)}
                  className="min-h-[44px] w-full rounded-xl border border-white/12 bg-[#0E1420] px-3.5 py-2 text-sm text-[#EDF1FA] focus:border-[#4F6DF5] focus:outline-none disabled:opacity-70"
                >
                  <option value="Kore">Kore (Calda)</option>
                  <option value="Zephyr">Zephyr (Naturale)</option>
                  <option value="Puck">Puck (Brillante)</option>
                  <option value="Charon">Charon (Profonda)</option>
                  <option value="Fenrir">Fenrir (Decisa)</option>
                </select>
              </div>

                <button
                  type="submit"
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#4F6DF5] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#5F7BFF] transition-colors cursor-pointer"
                >
                  {identitySaved && <Check className="h-4 w-4" />}
                  <span>{identitySaved ? 'Identità aggiornata' : 'Aggiorna identità'}</span>
                </button>
              </form>
            </section>
          )}

          {isGuest && guestVault ? (
            <>
              {/* Utente Prova Cloud & Device Vault Card */}
              <section className="rounded-2xl border border-emerald-400/35 bg-[#121826] p-5 sm:p-6 space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <FolderLock className="mt-0.5 h-5 w-5 shrink-0 text-emerald-300" />
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-semibold text-[#EDF1FA]">
                          UTENTE PROVA (Anonimo)
                        </h3>
                        <span className="rounded-md border border-emerald-400/35 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-200">
                          Cloud UID + Dispositivo
                        </span>
                      </div>
                      <p className="mt-1 text-xs leading-relaxed text-[#9BAAC4]">
                        Chat, progetti, ricordi e preferenze salvati su Firestore sotto il tuo UID anonimo e copiati sul dispositivo in <span className="font-mono text-[#CBD5E1]">NOVA/GUEST/</span>. Puoi collegare Google o Email in ogni momento mantenendo lo stesso UID.
                      </p>
                    </div>
                  </div>
                </div>

                {cloudSync.user && (
                  <div className="rounded-xl border border-emerald-500/20 bg-[#0E1420] p-3.5 space-y-2 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[11px] text-[#CBD5E1] truncate">
                        UID: {cloudSync.user.uid}
                      </span>
                      <span className="text-[11px] font-semibold text-emerald-300 shrink-0">
                        {cloudSync.syncStatus === 'syncing'
                          ? 'Sincronizzo...'
                          : cloudSync.syncStatus === 'error'
                            ? 'Errore cloud'
                            : 'Cloud attivo'}
                      </span>
                    </div>
                    {cloudSync.lastSyncedAt && (
                      <p className="text-[11px] text-[#7D8DA8] tabular-nums">
                        Ultima sincronizzazione cloud:{' '}
                        {new Date(cloudSync.lastSyncedAt).toLocaleTimeString('it-IT')}
                      </p>
                    )}
                    {cloudSync.cloudError && (
                      <p className="text-[11px] text-rose-300">{cloudSync.cloudError}</p>
                    )}
                    <div className="flex flex-wrap gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => void cloudSync.onSyncNow()}
                        disabled={cloudSync.syncStatus === 'syncing'}
                        className="flex-1 min-h-[36px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-emerald-400/30 bg-emerald-500/10 px-3 py-1.5 text-[11px] font-semibold text-emerald-100 hover:bg-emerald-500/20 disabled:opacity-50 cursor-pointer whitespace-nowrap"
                      >
                        <RefreshCw
                          className={`h-3.5 w-3.5 ${
                            cloudSync.syncStatus === 'syncing' ? 'animate-spin' : ''
                          }`}
                        />
                        <span>Sincronizza Cloud</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void cloudSync.onPullFromCloud()}
                        disabled={cloudSync.syncStatus === 'syncing'}
                        className="flex-1 min-h-[36px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/12 bg-[#161E31] px-3 py-1.5 text-[11px] font-medium text-[#EDF1FA] hover:bg-[#1E2942] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                      >
                        <CloudDownload className="h-3.5 w-3.5 text-[#8CA4FF]" />
                        <span>Ripristina dal Cloud</span>
                      </button>
                    </div>
                  </div>
                )}

                <div className="rounded-xl border border-white/8 bg-[#0E1420] p-3.5 space-y-1.5 text-xs tabular-nums">
                  <p className="font-medium text-[#EDF1FA]">
                    {guestVault.status.driver === 'android_private_data'
                      ? 'Memoria Android · Directory.Data/NOVA/GUEST'
                      : 'Memoria Web / PWA · IndexedDB (NOVA_GUEST_VAULT_DB)'}
                  </p>
                  <p className="text-[11px] text-[#9BAAC4]">
                    Spazio utilizzato: {formatCloudBytes(guestVault.status.totalBytes)}
                    {guestVault.status.lastSavedAt
                      ? ` · Salvato alle ${new Date(guestVault.status.lastSavedAt).toLocaleTimeString('it-IT')}`
                      : ''}
                  </p>
                  <p className="text-[11px] text-[#7D8DA8]">
                    Cartelle: PROFILE · MEMORY · CONVERSATIONS · PROJECTS · SETTINGS · ATTACHMENTS
                  </p>
                </div>

                {guestVault.status.lastError && (
                  <div className="flex items-start gap-2 rounded-xl border border-rose-500/35 bg-rose-950/30 px-3.5 py-2.5 text-xs text-rose-100">
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                    <span>{guestVault.status.lastError}</span>
                  </div>
                )}

                {vaultMessage && (
                  <p className={`text-xs ${vaultMessage.isError ? 'text-red-300' : 'text-emerald-300'}`}>
                    {vaultMessage.text}
                  </p>
                )}

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => void guestVault.onExportArchive()}
                    className="flex-1 min-h-[42px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#4F6DF5] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#5F7BFF] transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Download className="h-4 w-4" />
                    <span>Esporta archivio (JSON)</span>
                  </button>

                  {onSwitchToManager && (
                    <button
                      type="button"
                      onClick={onSwitchToManager}
                      className="flex-1 min-h-[42px] inline-flex items-center justify-center gap-2 rounded-xl border border-emerald-400/35 bg-emerald-500/10 px-3.5 py-2 text-xs font-semibold text-emerald-100 hover:bg-emerald-500/20 transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <LogIn className="h-4 w-4 text-emerald-300" />
                      <span>Collega Google o Email</span>
                    </button>
                  )}
                </div>

                {/* Clear Guest Local Vault */}
                <div className="border-t border-white/8 pt-3 space-y-2.5">
                  {!confirmClearGuestOpen ? (
                    <button
                      type="button"
                      onClick={() => setConfirmClearGuestOpen(true)}
                      className="w-full min-h-[40px] inline-flex items-center justify-center gap-2 rounded-xl border border-rose-500/35 bg-rose-950/20 px-4 py-2 text-xs font-semibold text-rose-200 hover:bg-rose-950/40 transition-colors cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>Cancella archivio locale ospite</span>
                    </button>
                  ) : (
                    <div className="rounded-xl border border-rose-500/40 bg-rose-950/30 p-3.5 space-y-2.5">
                      <p className="text-xs text-rose-100 leading-relaxed">
                        Confermi di voler eliminare definitivamente chat, ricordi, progetti e allegati salvati in <span className="font-mono">NOVA/GUEST/</span> su questo dispositivo? L’account Manager e Firebase non vengono toccati.
                      </p>
                      <div className="flex gap-2">
                        <button
                          type="button"
                          disabled={isClearingGuest}
                          onClick={() => void handleConfirmClearGuest()}
                          className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-500 disabled:opacity-50 cursor-pointer"
                        >
                          {isClearingGuest ? 'Eliminazione...' : 'Conferma cancellazione'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmClearGuestOpen(false)}
                          className="rounded-lg border border-white/15 px-3 py-1.5 text-xs text-[#EDF1FA] hover:bg-white/5 cursor-pointer"
                        >
                          Annulla
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              </section>

              {/* Guest Attachments in NOVA/GUEST/ATTACHMENTS/ */}
              <section className="rounded-2xl border border-white/10 bg-[#121826] p-5 sm:p-6 space-y-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <HardDrive className="h-4 w-4 text-emerald-400" />
                    <h3 className="text-sm font-semibold text-[#EDF1FA]">
                      Allegati locali (NOVA/GUEST/ATTACHMENTS)
                    </h3>
                  </div>
                  <button
                    type="button"
                    onClick={() => guestAttachmentInputRef.current?.click()}
                    className="inline-flex items-center gap-1 rounded-lg border border-white/12 bg-[#161E31] px-2.5 py-1.5 text-[11px] font-medium text-[#EDF1FA] hover:bg-[#1E2942] cursor-pointer"
                  >
                    <Upload className="h-3.5 w-3.5 text-emerald-300" />
                    <span>Salva file</span>
                  </button>
                  <input
                    ref={guestAttachmentInputRef}
                    type="file"
                    onChange={handleUploadGuestAttachment}
                    className="hidden"
                  />
                </div>

                <div className="space-y-2 max-h-52 overflow-y-auto pr-1">
                  {guestVault.attachments.length === 0 ? (
                    <p className="text-xs text-[#7D8DA8]">
                      Nessun file salvato nella cartella allegati ospite. Puoi salvare immagini da Studio Foto o caricare documenti qui.
                    </p>
                  ) : (
                    guestVault.attachments.map((att) => (
                      <div
                        key={att.id}
                        className="flex items-center justify-between gap-2 rounded-lg border border-white/8 bg-[#0E1420] px-3 py-2"
                      >
                        <div className="min-w-0">
                          <p className="truncate font-mono text-xs font-medium text-[#EDF1FA]">
                            {att.name}
                          </p>
                          <p className="text-[11px] text-[#7D8DA8] tabular-nums">
                            {formatCloudBytes(att.size)} · {att.source} · {new Date(att.createdAt).toLocaleDateString('it-IT')}
                          </p>
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => void guestVault.onExportAttachment(att)}
                            className="min-h-[32px] min-w-[32px] inline-flex items-center justify-center rounded-md text-[#8CA4FF] hover:bg-white/5 cursor-pointer"
                            aria-label={`Esporta ${att.name}`}
                          >
                            <Download className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => void guestVault.onRemoveAttachment(att.id)}
                            className="min-h-[32px] min-w-[32px] inline-flex items-center justify-center rounded-md text-[#7D8DA8] hover:bg-white/5 hover:text-red-400 cursor-pointer"
                            aria-label={`Elimina ${att.name}`}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </section>
            </>
          ) : (
            <>
              {/* Firebase Cloud Account Synchronization */}
              <section className="rounded-2xl border border-[#4F6DF5]/35 bg-[#121826] p-5 sm:p-6 space-y-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <Cloud className="mt-0.5 h-5 w-5 shrink-0 text-[#8CA4FF]" />
                    <div className="min-w-0">
                      <h3 className="text-base font-semibold text-[#EDF1FA]">
                        Sincronizzazione Cloud · Account Personale
                      </h3>
                      <p className="mt-1 text-xs leading-relaxed text-[#9BAAC4]">
                        Firebase configurato (progetto <span className="font-mono text-[#CBD5E1]">{FIREBASE_PROJECT_ID}</span>). Collega il tuo account Google per salvare identità, ricordi, progetti, attività e codice nel cloud. Le chat restano solo sul dispositivo e le vecchie conversazioni su Firebase non vengono toccate né eliminate.
                      </p>
                    </div>
                  </div>
                </div>

                {!cloudSync.authReady ? (
                  <div className="flex items-center gap-2 text-xs text-[#9BAAC4]">
                    <Loader2 className="h-4 w-4 animate-spin text-[#8CA4FF]" />
                    <span>Verifica sessione Firebase in corso...</span>
                  </div>
                ) : !cloudSync.user ? (
                  <div className="space-y-3">
                    <button
                      type="button"
                      onClick={() => void cloudSync.onSignIn()}
                      className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#4F6DF5] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#5F7BFF] transition-colors cursor-pointer"
                    >
                      <LogIn className="h-4 w-4" />
                      <span>Accedi con Google e sincronizza</span>
                    </button>
                    <p className="text-[11px] text-[#7D8DA8]">
                      I dati locali esistenti vengono uniti automaticamente al tuo account al primo accesso.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-3.5">
                    <div className="rounded-xl border border-white/8 bg-[#0E1420] p-3.5 space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-sm font-medium text-[#EDF1FA] truncate">
                          {cloudSync.user.displayName || cloudSync.user.email}
                        </p>
                        <span className="text-xs font-medium text-emerald-300 shrink-0">
                          {cloudSync.syncStatus === 'syncing'
                            ? 'Sincronizzo...'
                            : cloudSync.syncStatus === 'error'
                              ? 'Errore sync'
                              : 'Cloud attivo'}
                        </span>
                      </div>
                      <p className="text-xs text-[#9BAAC4] truncate">{cloudSync.user.email}</p>
                      {cloudSync.lastSyncedAt && (
                        <p className="text-[11px] text-[#7D8DA8] tabular-nums">
                          Ultima sincronizzazione:{' '}
                          {new Date(cloudSync.lastSyncedAt).toLocaleTimeString('it-IT')}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => void cloudSync.onSyncNow()}
                        disabled={cloudSync.syncStatus === 'syncing'}
                        className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#4F6DF5] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#5F7BFF] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                      >
                        <RefreshCw
                          className={`h-3.5 w-3.5 ${
                            cloudSync.syncStatus === 'syncing' ? 'animate-spin' : ''
                          }`}
                        />
                        <span>Sincronizza ora</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => void cloudSync.onPullFromCloud()}
                        disabled={cloudSync.syncStatus === 'syncing'}
                        className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-white/12 bg-[#161E31] px-3.5 py-2 text-xs font-medium text-[#EDF1FA] hover:bg-[#1E2942] disabled:opacity-50 cursor-pointer whitespace-nowrap"
                      >
                        <CloudDownload className="h-3.5 w-3.5 text-[#8CA4FF]" />
                        <span>Scarica dal cloud</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => void cloudSync.onSignOut()}
                        className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-white/12 bg-[#161E31] px-3.5 py-2 text-xs font-medium text-[#CBD5E1] hover:border-red-500/40 hover:text-red-300 cursor-pointer whitespace-nowrap"
                      >
                        <LogOut className="h-3.5 w-3.5" />
                        <span>Esci</span>
                      </button>
                    </div>
                  </div>
                )}

                {cloudSync.cloudError && (
                  <p className="text-xs text-red-300">{cloudSync.cloudError}</p>
                )}
              </section>

              {/* Archive & Portability */}
              <section className="rounded-2xl border border-white/10 bg-[#121826] p-5 sm:p-6 space-y-4">
                <div className="flex items-start gap-3">
                  <HardDrive className="mt-0.5 h-5 w-5 shrink-0 text-[#8CA4FF]" />
                  <div>
                    <h3 className="text-base font-semibold text-[#EDF1FA]">
                      Archivio locale & Trasferimento
                    </h3>
                    <p className="mt-1 text-xs leading-relaxed text-[#9BAAC4]">
                      I tuoi dati (identità, ricordi, progetti, attività, codice e conversazioni) sono salvati in locale su questo dispositivo. Puoi esportarli o importarli in qualsiasi momento.
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      onExportJson();
                      setSyncMessage({ text: 'Esportazione NOVA_MEMORY.json completata.' });
                    }}
                    className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#4F6DF5] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#5F7BFF] transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <Download className="h-4 w-4" />
                    <span>Esporta JSON</span>
                  </button>

                  {isManager && (
                    <>
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-white/12 bg-[#161E31] px-4 py-2.5 text-sm font-medium text-[#EDF1FA] hover:bg-[#1E2942] transition-colors whitespace-nowrap cursor-pointer"
                      >
                        <Upload className="h-4 w-4" />
                        <span>Importa JSON</span>
                      </button>
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept=".json,application/json"
                        onChange={handleFileSelected}
                        className="hidden"
                      />
                    </>
                  )}
                </div>

                {pendingImportRaw && (
                  <div className="rounded-xl border border-amber-500/40 bg-amber-950/30 p-3.5 space-y-2.5">
                    <p className="text-xs text-amber-100">
                      Sostituire la memoria attuale con il file importato? Esporta prima un backup se desideri conservare i dati correnti.
                    </p>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={confirmImport}
                        className="rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-400 cursor-pointer"
                      >
                        Conferma importazione
                      </button>
                      <button
                        type="button"
                        onClick={() => setPendingImportRaw(null)}
                        className="rounded-lg border border-white/15 px-3 py-1.5 text-xs text-[#EDF1FA] hover:bg-white/5 cursor-pointer"
                      >
                        Annulla
                      </button>
                    </div>
                  </div>
                )}

                {syncMessage && (
                  <p
                    className={`text-xs ${
                      syncMessage.isError ? 'text-red-300' : 'text-emerald-300'
                    }`}
                  >
                    {syncMessage.text}
                  </p>
                )}
              </section>
            </>
          )}
        </div>

        {/* Semantic Memories Column */}
        <section className="lg:col-span-7 rounded-2xl border border-white/10 bg-[#121826] p-5 sm:p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-lg font-semibold text-[#EDF1FA]">Ricordi</h3>
              <p className="text-xs text-[#9BAAC4]">
                Recuperati automaticamente per somiglianza semantica quando conversi con NOVA.
              </p>
            </div>
            <span className="text-xs text-[#8CA4FF] tabular-nums">
              {brain.memories.length} elementi
            </span>
          </div>

          <form onSubmit={handleRemember} className="space-y-3">
            <textarea
              rows={3}
              value={newMemory}
              onChange={(e) => setNewMemory(e.target.value)}
              placeholder="Informazione, preferenza o contesto importante da ricordare..."
              className="w-full rounded-xl border border-white/12 bg-[#0E1420] p-3.5 text-sm text-[#EDF1FA] placeholder:text-[#64748B] focus:border-[#4F6DF5] focus:outline-none"
            />
            <div className="flex flex-wrap items-center gap-2.5">
              <select
                aria-label="Categoria ricordo"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="min-h-[44px] rounded-xl border border-white/12 bg-[#0E1420] px-3.5 py-2 text-sm text-[#EDF1FA] focus:border-[#4F6DF5] focus:outline-none"
              >
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <button
                type="submit"
                disabled={!newMemory.trim() || isSavingMemory}
                className="min-h-[44px] inline-flex items-center gap-2 rounded-xl bg-[#4F6DF5] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#5F7BFF] disabled:opacity-50 transition-colors cursor-pointer"
              >
                <Brain className="h-4 w-4" />
                <span>{isSavingMemory ? 'Indicizzazione...' : 'Aggiungi alla memoria'}</span>
              </button>
            </div>
          </form>

          {/* Search Memories */}
          <div className="relative">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64748B]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filtra ricordi salvati..."
              className="min-h-[40px] w-full rounded-xl border border-white/10 bg-[#0E1420] pl-10 pr-4 py-2 text-sm text-[#EDF1FA] placeholder:text-[#64748B] focus:border-[#4F6DF5] focus:outline-none"
            />
          </div>

          <div className="space-y-2.5 max-h-[480px] overflow-y-auto pr-1">
            {filteredMemories.length === 0 ? (
              <p className="rounded-xl border border-white/6 bg-[#0E1420] p-5 text-sm text-[#9BAAC4]">
                {brain.memories.length === 0
                  ? 'La memoria è ancora vuota. Aggiungi un ricordo qui sopra oppure conversa con NOVA per salvarli automaticamente.'
                  : 'Nessun ricordo corrisponde alla ricerca.'}
              </p>
            ) : (
              filteredMemories.map((m) => (
                <div
                  key={m.id}
                  className="flex items-start justify-between gap-3 rounded-xl border border-white/8 bg-[#0E1420] p-4"
                >
                  <div className="min-w-0">
                    <p className="text-sm leading-relaxed text-[#EDF1FA] whitespace-pre-wrap">
                      {m.text}
                    </p>
                    <p className="mt-2 text-xs text-[#7D8DA8] tabular-nums">
                      <span>{m.category || 'Personale'}</span>
                      <span className="mx-1.5" aria-hidden="true">·</span>
                      <span>{new Date(m.date).toLocaleDateString('it-IT')}</span>
                      <span className="mx-1.5" aria-hidden="true">·</span>
                      <span>
                        {Array.isArray(m.embedding) && m.embedding.length > 0
                          ? 'Indicizzata per recupero automatico'
                          : 'Salvata localmente'}
                      </span>
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onDeleteMemory(m.id)}
                    className="min-h-[36px] min-w-[36px] inline-flex items-center justify-center rounded-lg text-[#7D8DA8] hover:bg-white/5 hover:text-red-400 transition-colors cursor-pointer shrink-0"
                    aria-label="Elimina ricordo"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              ))
            )}
          </div>
        </section>
      </div>

      {/* Private Local NOVA Storage Vault (Authenticated/Manager Only — hidden in Guest mode) */}
      {!isGuest && (
      <section className="rounded-2xl border border-emerald-500/30 bg-[#121826] p-5 sm:p-6 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <FolderLock className="mt-0.5 h-5 w-5 shrink-0 text-emerald-400" />
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-lg font-semibold text-[#EDF1FA]">
                  Memoria Locale Privata NOVA
                </h3>
                <span className="inline-flex items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-950/50 px-2 py-0.5 text-[11px] font-semibold text-emerald-200">
                  <ShieldCheck className="h-3 w-3" />
                  <span>Modalità LIMITATA</span>
                </span>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-[#9BAAC4]">
                Archivio privato confinato esclusivamente nella cartella interna dell’app <span className="font-mono text-[#CBD5E1]">NOVA/</span>. Nessun permesso di accesso generale alla memoria del dispositivo o <span className="font-mono text-[#CBD5E1]">MANAGE_EXTERNAL_STORAGE</span>.
              </p>
            </div>
          </div>

          <div className="rounded-xl border border-white/10 bg-[#0E1420] px-3.5 py-2.5 text-xs tabular-nums shrink-0">
            <p className="text-[#CBD5E1] font-medium">
              {privateVault.vaultStatus.driver === 'android_private_data'
                ? 'Fonte primaria: Android · Directory.Data/NOVA'
                : 'Fonte primaria: Web / PWA · IndexedDB NOVA/'}
            </p>
            <p className="mt-0.5 text-[11px] text-[#7D8DA8]">
              Peso locale: {formatCloudBytes(privateVault.vaultStatus.totalBytes)} · localStorage solo copia secondaria leggera
            </p>
          </div>
        </div>

        {(privateVault.vaultStatus.lastError || privateVault.vaultStatus.storageWarning) && (
          <div className="rounded-xl border border-amber-500/40 bg-amber-950/25 px-4 py-3 text-xs text-amber-100 space-y-1">
            {privateVault.vaultStatus.lastError && <p>{privateVault.vaultStatus.lastError}</p>}
            {privateVault.vaultStatus.storageWarning && (
              <p>{privateVault.vaultStatus.storageWarning}</p>
            )}
          </div>
        )}

        {/* 3-Layer Separation Status & Pre-Migration Backup/Restore */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
          <div className="rounded-xl border border-white/8 bg-[#0E1420] p-4 space-y-1.5">
            <p className="text-xs font-semibold text-[#8CA4FF]">1. Dati locali dell’utente</p>
            <p className="text-xs text-[#9BAAC4] leading-relaxed">
              Sessioni ({brain.chatSessions?.length || 1}), messaggi ({brain.conversations.length}), preferenze locali, {privateVault.workNotes.length} note lavoro riservate e {privateVault.savedFiles.length} file privati restano solo in <span className="font-mono text-[#CBD5E1]">NOVA/</span> (zero sync automatico su Firebase).
            </p>
          </div>

          <div className="rounded-xl border border-white/8 bg-[#0E1420] p-4 space-y-1.5">
            <p className="text-xs font-semibold text-emerald-300">2. Memoria centrale NOVA (Firebase)</p>
            <p className="text-xs text-[#9BAAC4] leading-relaxed">
              Identità, {brain.memories.length} ricordi semantici, {brain.projects.length} progetti, {brain.tasks.length} attività e codice restano sincronizzati nel cervello cloud centrale.
            </p>
          </div>

          <div className="rounded-xl border border-amber-500/25 bg-[#0E1420] p-4 space-y-1.5">
            <p className="text-xs font-semibold text-amber-200">3. Impostazioni sincronizzazione</p>
            <p className="text-xs text-[#9BAAC4] leading-relaxed">
              Sync chat disattivato ({privateVault.syncSettings.migrationStatus}). Le vecchie conversazioni già presenti su Firebase non vengono modificate né eliminate.
            </p>
          </div>
        </div>

        {/* Pre-Migration Full Export & Restore */}
        <div className="rounded-xl border border-white/10 bg-[#0E1420] p-4 space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h4 className="text-sm font-semibold text-[#EDF1FA]">
                Esportazione e Ripristino Completo (Pre-Migrazione)
              </h4>
              <p className="mt-0.5 text-xs text-[#9BAAC4]">
                La disinstallazione rimuove la cartella privata <span className="font-mono text-[#CBD5E1]">NOVA</span>: esegui sempre un backup prima della migrazione o di disinstallare l’app.
              </p>
              {privateVault.syncSettings.lastPreMigrationBackupAt && (
                <p className="mt-1 text-[11px] text-emerald-300 tabular-nums">
                  Ultimo backup completo eseguito il{' '}
                  {new Date(privateVault.syncSettings.lastPreMigrationBackupAt).toLocaleString('it-IT')}
                </p>
              )}
            </div>

            <div className="flex flex-wrap gap-2 shrink-0">
              <button
                type="button"
                onClick={async () => {
                  try {
                    const summary = await privateVault.onExportPreMigrationBackup();
                    setVaultMessage({
                      text: `Backup completo verificato esportato (${summary.chatSessionsCount} chat, ${summary.messagesCount} messaggi, ${summary.attachmentRefsCount} riferimenti allegati, ${summary.workNotesCount} appunti, ${summary.savedFilesCount} file, ${summary.memoriesCount} ricordi, ${summary.projectsCount} progetti, ${summary.tasksCount} attività).`,
                    });
                  } catch (err) {
                    setVaultMessage({
                      text:
                        err instanceof Error
                          ? err.message
                          : 'Errore durante la generazione del backup completo.',
                      isError: true,
                    });
                  }
                }}
                className="min-h-[42px] inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Download className="h-4 w-4" />
                <span>Esporta Backup Completo</span>
              </button>

              <button
                type="button"
                onClick={() => vaultBackupInputRef.current?.click()}
                className="min-h-[42px] inline-flex items-center gap-2 rounded-xl border border-white/15 bg-[#161E31] px-4 py-2 text-xs font-medium text-[#EDF1FA] hover:bg-[#1E2942] transition-colors cursor-pointer whitespace-nowrap"
              >
                <Upload className="h-4 w-4" />
                <span>Ripristina da Backup</span>
              </button>
              <input
                ref={vaultBackupInputRef}
                type="file"
                accept=".json,application/json"
                onChange={handleBackupFileSelected}
                className="hidden"
              />
            </div>
          </div>

          {pendingBackupRaw && (
            <div className="rounded-xl border border-amber-500/40 bg-amber-950/30 p-3.5 space-y-2.5">
              <p className="text-xs text-amber-100">
                Ripristinare il backup completo nella cartella privata <span className="font-mono">NOVA/</span>? I dati locali attuali verranno sostituiti con quelli del backup selezionato.
              </p>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => void confirmBackupRestore()}
                  className="rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-400 cursor-pointer"
                >
                  Conferma ripristino completo
                </button>
                <button
                  type="button"
                  onClick={() => setPendingBackupRaw(null)}
                  className="rounded-lg border border-white/15 px-3 py-1.5 text-xs text-[#EDF1FA] hover:bg-white/5 cursor-pointer"
                >
                  Annulla
                </button>
              </div>
            </div>
          )}

          {vaultMessage && (
            <p className={`text-xs ${vaultMessage.isError ? 'text-red-300' : 'text-emerald-300'}`}>
              {vaultMessage.text}
            </p>
          )}
        </div>

        {/* Work Info (Local-Only, Never Synced) & Private Saved Files (NOVA/files/) */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Local-only private work notes */}
          <div className="rounded-xl border border-white/10 bg-[#0E1420] p-4 space-y-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Lock className="h-4 w-4 text-amber-300" />
                <h4 className="text-sm font-semibold text-[#EDF1FA]">
                  Informazioni di lavoro locali (no cloud)
                </h4>
              </div>
              <span className="text-[11px] text-[#7D8DA8] tabular-nums">
                {privateVault.workNotes.length} note
              </span>
            </div>
            <p className="text-xs text-[#9BAAC4]">
              Annotazioni lavorative salvate esclusivamente in <span className="font-mono text-[#CBD5E1]">NOVA/local_data/work_private.json</span> e mai sincronizzate su Firestore.
            </p>

            <form onSubmit={(e) => void handleAddWorkNoteSubmit(e)} className="space-y-2.5">
              <input
                type="text"
                value={workTitle}
                onChange={(e) => setWorkTitle(e.target.value)}
                placeholder="Titolo nota di lavoro locale..."
                className="min-h-[40px] w-full rounded-lg border border-white/12 bg-[#121826] px-3 py-2 text-xs text-[#EDF1FA] placeholder:text-[#64748B] focus:border-[#4F6DF5] focus:outline-none"
              />
              <textarea
                rows={2}
                value={workContent}
                onChange={(e) => setWorkContent(e.target.value)}
                placeholder="Dettagli riservati che restano solo su questo dispositivo..."
                className="w-full rounded-lg border border-white/12 bg-[#121826] p-3 text-xs text-[#EDF1FA] placeholder:text-[#64748B] focus:border-[#4F6DF5] focus:outline-none"
              />
              <button
                type="submit"
                disabled={!workTitle.trim() && !workContent.trim()}
                className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg bg-[#4F6DF5] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#5F7BFF] disabled:opacity-50 cursor-pointer"
              >
                <Lock className="h-3.5 w-3.5" />
                <span>Salva solo in locale</span>
              </button>
            </form>

            <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
              {privateVault.workNotes.length === 0 ? (
                <p className="text-xs text-[#7D8DA8]">
                  Nessuna informazione di lavoro privata salvata.
                </p>
              ) : (
                privateVault.workNotes.map((note) => (
                  <div
                    key={note.id}
                    className="flex items-start justify-between gap-2 rounded-lg border border-white/8 bg-[#121826] p-3"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[#EDF1FA] truncate">{note.title}</p>
                      {note.content && (
                        <p className="mt-1 text-xs text-[#AAB8CE] whitespace-pre-wrap">
                          {note.content}
                        </p>
                      )}
                      <p className="mt-1 text-[10px] text-amber-200/80">
                        Solo locale · Non sincronizzata nel cloud
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void privateVault.onDeleteWorkNote(note.id)}
                      className="min-h-[32px] min-w-[32px] inline-flex items-center justify-center rounded-md text-[#7D8DA8] hover:bg-white/5 hover:text-red-400 cursor-pointer shrink-0"
                      aria-label={`Elimina nota ${note.title}`}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Private user-created files inside NOVA/files/ */}
          <div className="rounded-xl border border-white/10 bg-[#0E1420] p-4 space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <FolderLock className="h-4 w-4 text-emerald-400" />
                <h4 className="text-sm font-semibold text-[#EDF1FA]">
                  File privati in NOVA/files/
                </h4>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setShowCreateFileBox((v) => !v)}
                  className="inline-flex items-center gap-1 rounded-lg border border-white/12 bg-[#161E31] px-2.5 py-1.5 text-[11px] font-medium text-[#EDF1FA] hover:bg-[#1E2942] cursor-pointer"
                >
                  <FilePlus2 className="h-3.5 w-3.5 text-[#8CA4FF]" />
                  <span>Nuovo file</span>
                </button>
                <button
                  type="button"
                  onClick={() => privateFileUploadRef.current?.click()}
                  className="inline-flex items-center gap-1 rounded-lg border border-white/12 bg-[#161E31] px-2.5 py-1.5 text-[11px] font-medium text-[#EDF1FA] hover:bg-[#1E2942] cursor-pointer"
                >
                  <Upload className="h-3.5 w-3.5 text-emerald-300" />
                  <span>Salva file</span>
                </button>
                <input
                  ref={privateFileUploadRef}
                  type="file"
                  onChange={handleUploadIntoPrivateFolder}
                  className="hidden"
                />
              </div>
            </div>
            <p className="text-xs text-[#9BAAC4]">
              File creati o salvati da Codice, Foto o manualmente dentro la cartella privata dell’app.
            </p>

            {showCreateFileBox && (
              <form onSubmit={(e) => void handleCreatePrivateTextFile(e)} className="space-y-2 rounded-lg border border-white/10 bg-[#121826] p-3">
                <input
                  type="text"
                  value={newFileTitle}
                  onChange={(e) => setNewFileTitle(e.target.value)}
                  placeholder="Nome file (es. appunti.txt o schema.json)"
                  className="min-h-[38px] w-full rounded-lg border border-white/12 bg-[#0E1420] px-3 py-1.5 text-xs text-[#EDF1FA] placeholder:text-[#64748B] focus:border-[#4F6DF5] focus:outline-none"
                />
                <textarea
                  rows={3}
                  value={newFileBody}
                  onChange={(e) => setNewFileBody(e.target.value)}
                  placeholder="Contenuto del file privato..."
                  className="w-full rounded-lg border border-white/12 bg-[#0E1420] p-2.5 font-mono text-xs text-[#EDF1FA] placeholder:text-[#64748B] focus:border-[#4F6DF5] focus:outline-none"
                />
                <div className="flex gap-2">
                  <button
                    type="submit"
                    className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 cursor-pointer"
                  >
                    Crea in NOVA/files
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowCreateFileBox(false)}
                    className="rounded-lg border border-white/15 px-3 py-1.5 text-xs text-[#CBD5E1] hover:bg-white/5 cursor-pointer"
                  >
                    Chiudi
                  </button>
                </div>
              </form>
            )}

            <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
              {privateVault.savedFiles.length === 0 ? (
                <p className="text-xs text-[#7D8DA8]">
                  Nessun file salvato nella cartella privata NOVA/files/. I salvataggi da Codice, Foto o i file creati qui compariranno automaticamente.
                </p>
              ) : (
                privateVault.savedFiles.map((file) => (
                  <div
                    key={file.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-white/8 bg-[#121826] px-3 py-2"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-mono text-xs font-medium text-[#EDF1FA]">
                        {file.name}
                      </p>
                      <p className="text-[11px] text-[#7D8DA8] tabular-nums">
                        {formatCloudBytes(file.size)} · {file.source} · {new Date(file.createdAt).toLocaleDateString('it-IT')}
                      </p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => void privateVault.onExportUserFile(file)}
                        className="min-h-[32px] min-w-[32px] inline-flex items-center justify-center rounded-md text-[#8CA4FF] hover:bg-white/5 cursor-pointer"
                        aria-label={`Esporta ${file.name}`}
                      >
                        <Download className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void privateVault.onDeleteUserFile(file.id)}
                        className="min-h-[32px] min-w-[32px] inline-flex items-center justify-center rounded-md text-[#7D8DA8] hover:bg-white/5 hover:text-red-400 cursor-pointer"
                        aria-label={`Elimina ${file.name}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </section>
      )}

      {universalMemory && (
        <UniversalMemoryPanel
          loaded={universalMemory.loaded}
          entries={universalMemory.entries}
          excludedChatIds={universalMemory.excludedChatIds}
          derivedNotes={universalMemory.derivedNotes}
          projects={brain.projects}
          onSearchChats={universalMemory.onSearchChats}
          onGetProjectTimeline={universalMemory.onGetProjectTimeline}
          onToggleChatExclusion={universalMemory.onToggleChatExclusion}
          onUpdateDerivedNote={universalMemory.onUpdateDerivedNote}
          onDeleteDerivedNote={universalMemory.onDeleteDerivedNote}
          onPromoteToTechnicalKnowledge={!isGuest && isManager ? technicalKnowledge?.onAddEntry : undefined}
          onMarkNotePromoted={universalMemory.onMarkNotePromoted}
          onJumpToChat={onJumpToChat}
        />
      )}

      {!isGuest && isManager && technicalKnowledge && (
        <section
          id="nova-technical-knowledge"
          className="rounded-2xl border border-[#4F6DF5]/25 bg-[#121826] p-5 sm:p-6"
        >
          <TechnicalKnowledgePanel
            readOnly={false}
            entries={technicalKnowledge.entries}
            loaded={technicalKnowledge.loaded}
            onAddEntry={technicalKnowledge.onAddEntry}
            onUpdateEntry={technicalKnowledge.onUpdateEntry}
            onDeleteEntry={technicalKnowledge.onDeleteEntry}
            onResetBaseline={technicalKnowledge.onResetBaseline}
          />
        </section>
      )}
    </div>
  );
};
