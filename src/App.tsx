import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDownCircle,
  Brain,
  CheckCircle2,
  ChevronDown,
  Cloud,
  Code2,
  FolderKanban,
  Image as ImageIcon,
  KeyRound,
  Layers,
  Link2,
  Loader2,
  LogIn,
  LogOut,
  Mail,
  MailCheck,
  MessageSquare,
  Mic,
  PanelLeftOpen,
  PanelRightOpen,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import { useNovaBrain } from './hooks/useNovaBrain';
import { useFirebaseSync } from './hooks/useFirebaseSync';
import { usePrivateVault } from './hooks/usePrivateVault';
import { useGuestVault } from './hooks/useGuestVault';
import { usePWAInstall } from './hooks/usePWAInstall';
import { useTechnicalKnowledge } from './hooks/useTechnicalKnowledge';
import { useAppBuilder } from './hooks/useAppBuilder';
import { useUniversalMemory } from './hooks/useUniversalMemory';
import { useAppUpdates } from './hooks/useAppUpdates';
import type { NovaLocalPreferences, NovaPage, NovaStorageProfile } from './types/nova';
import { setNovaAccessMode } from './utils/authFetch';
import { OfflineIndicator, PWAInstallButton } from './components/PWAControls';
import { HomeView } from './components/HomeView';
import { ChatView } from './components/ChatView';
import { AppBuilderView } from './components/AppBuilderView';
import { CodeLabView } from './components/CodeLabView';
import { PhotoLabView } from './components/PhotoLabView';
import { ProjectsView } from './components/ProjectsView';
import { MemoryView } from './components/MemoryView';
import { NovaSourceControl } from './components/NovaSourceModal';
import { GlobalSearchControl } from './components/GlobalSearchModal';
import { ChatHistoryDrawer, ProjectsDrawer } from './components/WorkspaceDrawers';
import { NovaLoginScreen } from './components/NovaLoginScreen';
import { UpdateCenterModal } from './components/UpdateCenterModal';
import {
  ManagerDashboardView,
  type ManagerSubTab,
} from './components/ManagerDashboardView';

const ALL_NAV_ITEMS: Array<{
  id: Exclude<NovaPage, 'home'>;
  label: string;
  icon: React.ReactNode;
  managerOnly?: boolean;
}> = [
  { id: 'chat', label: 'Chat', icon: <MessageSquare className="h-5 w-5" /> },
  { id: 'app_builder', label: 'Crea App', icon: <Layers className="h-5 w-5" /> },
  { id: 'code', label: 'Codice', icon: <Code2 className="h-5 w-5" />, managerOnly: true },
  { id: 'photo', label: 'Foto', icon: <ImageIcon className="h-5 w-5" /> },
  { id: 'projects', label: 'Progetti', icon: <FolderKanban className="h-5 w-5" /> },
  { id: 'memory', label: 'Memoria', icon: <Brain className="h-5 w-5" /> },
  { id: 'manager', label: 'Manager', icon: <ShieldCheck className="h-5 w-5" />, managerOnly: true },
];

export default function App() {
  const [storageProfile, setStorageProfile] = useState<NovaStorageProfile | null>(null);
  const [activeUid, setActiveUid] = useState<string | null>(null);
  const [linkAccountModalOpen, setLinkAccountModalOpen] = useState(false);
  const [linkEmailExpanded, setLinkEmailExpanded] = useState(false);
  const [linkDisplayName, setLinkDisplayName] = useState('');
  const [linkEmail, setLinkEmail] = useState('');
  const [linkPassword, setLinkPassword] = useState('');
  const [linkPasswordConfirm, setLinkPasswordConfirm] = useState('');
  const [linkLocalError, setLinkLocalError] = useState<string | null>(null);
  const [linkLocalSuccess, setLinkLocalSuccess] = useState<string | null>(null);
  const [confirmClearGuestInMenu, setConfirmClearGuestInMenu] = useState(false);
  const [managerRequestedTab, setManagerRequestedTab] = useState<ManagerSubTab | null>(null);

  const [activePrefsSnapshot, setActivePrefsSnapshot] = useState<NovaLocalPreferences | undefined>(
    undefined
  );
  const activePrefsUpdaterRef = useRef<((prefs: NovaLocalPreferences) => void) | null>(null);
  const handleApplyCloudPreferences = useCallback((prefs: NovaLocalPreferences) => {
    activePrefsUpdaterRef.current?.(prefs);
  }, []);

  const {
    brain,
    storageWarning,
    replaceBrain,
    updateIdentity,
    addMemory,
    deleteMemory,
    cacheMemoryEmbeddings,
    createNewChat,
    selectChat,
    togglePinChat,
    deleteChatSession,
    appendMessage,
    updateMessageById,
    clearConversations,
    clearActiveChatMessages,
    setCodeState,
    pushCodeSnapshot,
    addProject,
    deleteProject,
    addTask,
    toggleTask,
    deleteTask,
    setPhotoRequest,
    exportJson,
    validateAndImportJson,
  } = useNovaBrain(storageProfile, activeUid);

  const cloudSync = useFirebaseSync(
    brain,
    replaceBrain,
    activePrefsSnapshot,
    handleApplyCloudPreferences
  );
  const firebaseUid = cloudSync.user?.uid || null;
  const isGuest = Boolean(cloudSync.user?.isAnonymous);
  const isAuthenticatedAccount = Boolean(cloudSync.user && !cloudSync.user.isAnonymous);
  const isAuthenticatedVerified = Boolean(
    isAuthenticatedAccount && cloudSync.emailVerified && cloudSync.accountStatus !== 'disabled'
  );
  const derivedProfile: NovaStorageProfile | null = isGuest
    ? 'guest'
    : isAuthenticatedVerified
      ? 'authenticated'
      : null;

  useEffect(() => {
    setNovaAccessMode(derivedProfile);
    if (activeUid !== firebaseUid) {
      setActiveUid(firebaseUid);
    }
    if (storageProfile !== derivedProfile) {
      setStorageProfile(derivedProfile);
    }
  }, [derivedProfile, firebaseUid, activeUid, storageProfile]);

  const appUpdates = useAppUpdates(cloudSync.user);
  const privateVault = usePrivateVault(
    brain,
    replaceBrain,
    storageProfile === 'authenticated'
  );
  const guestVault = useGuestVault({
    enabled: storageProfile === 'guest',
    activeUid,
    brain,
    onHydrateBrain: replaceBrain,
  });

  useEffect(() => {
    const activePrefs = isGuest ? guestVault.preferences : privateVault.localPreferences;
    setActivePrefsSnapshot(activePrefs);
    activePrefsUpdaterRef.current = (cloudPrefs: NovaLocalPreferences) => {
      const same =
        activePrefs.preferredModel === cloudPrefs.preferredModel &&
        activePrefs.autoSpeak === cloudPrefs.autoSpeak &&
        activePrefs.autoSwitchOn503 === cloudPrefs.autoSwitchOn503 &&
        activePrefs.dictationLanguage === cloudPrefs.dictationLanguage;
      if (same) return;

      if (isGuest) {
        void guestVault.updatePreferences({
          preferredModel: cloudPrefs.preferredModel,
          autoSpeak: cloudPrefs.autoSpeak,
          autoSwitchOn503: cloudPrefs.autoSwitchOn503,
          dictationLanguage: cloudPrefs.dictationLanguage,
        });
      } else if (storageProfile === 'authenticated') {
        void privateVault.updateLocalPreferences({
          preferredModel: cloudPrefs.preferredModel,
          autoSpeak: cloudPrefs.autoSpeak,
          autoSwitchOn503: cloudPrefs.autoSwitchOn503,
          dictationLanguage: cloudPrefs.dictationLanguage,
        });
      }
    };
  }, [
    isGuest,
    storageProfile,
    guestVault.preferences,
    guestVault.updatePreferences,
    privateVault.localPreferences,
    privateVault.updateLocalPreferences,
  ]);

  const technicalKnowledge = useTechnicalKnowledge(storageProfile === 'authenticated');
  const universalMemory = useUniversalMemory({
    profile: storageProfile,
    sessions: brain.chatSessions || [],
    conversations: brain.conversations,
    projects: brain.projects,
  });
  const appBuilder = useAppBuilder({
    enabled: storageProfile === 'authenticated',
    identity: brain.identity,
    knowledgeEntries: technicalKnowledge.entries,
    onFindUniversalChatContext: (query) => universalMemory.searchChats(query, { limit: 4 }),
    onRecordVerifiedProcedure: technicalKnowledge.recordVerifiedProcedure,
    onRecordVerifiedErrorFix: technicalKnowledge.recordVerifiedErrorFix,
  });

  const { isInstalled } = usePWAInstall();
  const [page, setPage] = useState<NovaPage>('home');
  const [chatMode, setChatMode] = useState<'text' | 'live'>('text');
  const [memoryFilterHint, setMemoryFilterHint] = useState<string>('');
  const [leftHistoryOpen, setLeftHistoryOpen] = useState(false);
  const [rightProjectsOpen, setRightProjectsOpen] = useState(false);
  const [focusMessageId, setFocusMessageId] = useState<string | null>(null);
  const [draftChatPrompt, setDraftChatPrompt] = useState<string | null>(null);
  const [updateModalOpen, setUpdateModalOpen] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const accountMenuRef = useRef<HTMLDivElement | null>(null);

  const isManager = !isGuest && cloudSync.userRole === 'MANAGER';
  const userCanUseBuilderPreview =
    !isGuest && cloudSync.globalConfig?.userCanUseBuilderPreview !== false;

  const exitGuestToLoginScreen = async () => {
    await guestVault.flushNow();
    if (cloudSync.user?.isAnonymous) {
      await cloudSync.signOutUser().catch(() => {});
    }
    setNovaAccessMode(null);
    setStorageProfile(null);
    setActiveUid(null);
    setConfirmClearGuestInMenu(false);
    setLinkAccountModalOpen(false);
    setLinkEmailExpanded(false);
    setLinkLocalError(null);
    setLinkLocalSuccess(null);
    setAccountMenuOpen(false);
    setPage('home');
  };

  const openLinkAccountModal = () => {
    setAccountMenuOpen(false);
    setConfirmClearGuestInMenu(false);
    setLinkLocalError(null);
    setLinkLocalSuccess(null);
    setLinkAccountModalOpen(true);
  };

  const handleLinkWithGoogleClick = async () => {
    setLinkLocalError(null);
    setLinkLocalSuccess(null);
    const res = await cloudSync.linkAnonymousWithGoogle();
    if (!res.ok) {
      setLinkLocalError(res.error || 'Impossibile collegare Google all’account anonimo.');
      return;
    }
    setLinkAccountModalOpen(false);
    setLinkEmailExpanded(false);
  };

  const handleLinkWithEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLinkLocalError(null);
    setLinkLocalSuccess(null);
    if (!linkEmail.trim()) {
      setLinkLocalError('Inserisci un indirizzo email valido.');
      return;
    }
    if (linkPassword.length < 6) {
      setLinkLocalError('La password deve contenere almeno 6 caratteri.');
      return;
    }
    if (linkPassword !== linkPasswordConfirm) {
      setLinkLocalError('Le due password non coincidono.');
      return;
    }
    const res = await cloudSync.linkAnonymousWithEmail(
      linkEmail,
      linkPassword,
      linkDisplayName
    );
    if (!res.ok) {
      setLinkLocalError(res.error || 'Collegamento email non riuscito.');
      return;
    }
    setLinkLocalSuccess(res.notice || 'Account collegato! Verifica ora la tua email.');
    setLinkAccountModalOpen(false);
    setLinkEmailExpanded(false);
    setLinkPassword('');
    setLinkPasswordConfirm('');
  };

  const navItems = useMemo(() => {
    return ALL_NAV_ITEMS.filter((item) => {
      if (item.managerOnly && !isManager) return false;
      if (item.id === 'app_builder' && (isGuest || (!isManager && !userCanUseBuilderPreview))) {
        return false;
      }
      return true;
    });
  }, [isGuest, isManager, userCanUseBuilderPreview]);

  const mobileNavGridClass =
    navItems.length >= 7
      ? 'grid-cols-7'
      : navItems.length === 6
        ? 'grid-cols-6'
        : navItems.length === 5
          ? 'grid-cols-5'
          : 'grid-cols-4';

  const navigateTo = (target: NovaPage, mode: 'text' | 'live' = 'text') => {
    let safeTarget = target;
    if (!isManager && (safeTarget === 'manager' || safeTarget === 'code')) {
      safeTarget = 'home';
    }
    if ((isGuest || (!isManager && !userCanUseBuilderPreview)) && safeTarget === 'app_builder') {
      safeTarget = 'home';
    }
    setChatMode(mode);
    if (safeTarget !== 'memory') setMemoryFilterHint('');
    if (safeTarget !== 'chat') setFocusMessageId(null);
    setPage(safeTarget);
    setAccountMenuOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // Enforce separation if user role changes or guest/non-manager attempts restricted page
  useEffect(() => {
    if (!isGuest && cloudSync.roleLoading) return;
    if (!isManager && (page === 'manager' || page === 'code')) {
      setPage('home');
    } else if ((isGuest || (!isManager && !userCanUseBuilderPreview)) && page === 'app_builder') {
      setPage('home');
    }
  }, [isGuest, cloudSync.roleLoading, isManager, page, userCanUseBuilderPreview]);

  useEffect(() => {
    if (!accountMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (accountMenuRef.current && !accountMenuRef.current.contains(e.target as Node)) {
        setAccountMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setAccountMenuOpen(false);
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [accountMenuOpen]);

  useEffect(() => {
    const handleNavigateToInstall = () => {
      setMemoryFilterHint('');
      setFocusMessageId(null);
      setPage('home');
      window.setTimeout(() => {
        const el = document.getElementById('installa-nova');
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      }, 90);
    };
    window.addEventListener('nova-navigate-install', handleNavigateToInstall);
    return () => window.removeEventListener('nova-navigate-install', handleNavigateToInstall);
  }, []);

  const handleNavigateFromSearch = (
    target: NovaPage,
    filterHint?: string,
    extra?: { chatId?: string; focusMessageId?: string }
  ) => {
    let safeTarget = target;
    if (!isManager && (safeTarget === 'manager' || safeTarget === 'code')) {
      safeTarget = 'home';
    }
    if ((isGuest || (!isManager && !userCanUseBuilderPreview)) && safeTarget === 'app_builder') {
      safeTarget = 'home';
    }
    setMemoryFilterHint(filterHint || '');
    setChatMode('text');
    if (safeTarget === 'chat' && extra?.chatId) {
      selectChat(extra.chatId);
      setFocusMessageId(extra.focusMessageId || null);
    } else {
      setFocusMessageId(null);
    }
    setPage(safeTarget);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  if (!cloudSync.authReady) {
    return (
      <div className="min-h-screen bg-[#0B0F19] text-[#EDF1FA] flex flex-col items-center justify-center gap-3 p-6">
        <Loader2 className="h-7 w-7 animate-spin text-[#6382FF]" />
        <p className="text-sm text-[#9BAAC4]">Verifica sessione NOVA in corso...</p>
      </div>
    );
  }

  if (!cloudSync.user) {
    return (
      <NovaLoginScreen
        keepConnected={cloudSync.keepConnected}
        onChangeKeepConnected={cloudSync.setKeepConnected}
        signupPolicy={cloudSync.signupPolicy}
        isLoading={cloudSync.roleLoading}
        anonymousLoading={cloudSync.anonymousSigningIn}
        errorMessage={cloudSync.cloudError}
        infoMessage={cloudSync.authNotice}
        onEnterAnonymousGuest={cloudSync.signInAsAnonymousGuest}
        onSignInWithGoogle={cloudSync.signInWithGoogle}
        onSignInWithEmail={cloudSync.signInWithEmail}
        onRegisterWithEmail={cloudSync.registerWithEmail}
        onSendPasswordReset={cloudSync.sendPasswordReset}
      />
    );
  }

  if (isAuthenticatedAccount && cloudSync.user && !cloudSync.emailVerified) {
    return (
      <div className="min-h-screen bg-[#0B0F19] text-[#EDF1FA] flex flex-col justify-center px-4 py-8 sm:px-6">
        <div className="mx-auto w-full max-w-md rounded-2xl border border-white/10 bg-[#121826] p-6 sm:p-7 space-y-5">
          <div className="flex items-start gap-3">
            <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-300">
              <MailCheck className="h-5 w-5" />
            </span>
            <div>
              <h1 className="text-base font-semibold text-[#EDF1FA]">
                Verifica la tua email per attivare l’account NOVA
              </h1>
              <p className="mt-1 text-xs leading-relaxed text-[#9BAAC4]">
                Abbiamo inviato un link di conferma a{' '}
                <strong className="text-[#EDF1FA]">{cloudSync.user.email}</strong>. Apri il link nella tua posta (controlla anche Spam) e poi premi il pulsante qui sotto per entrare in NOVA.
              </p>
            </div>
          </div>

          {cloudSync.authNotice && (
            <div className="flex items-start gap-2 rounded-xl border border-emerald-500/35 bg-emerald-950/30 px-3.5 py-2.5 text-xs text-emerald-100">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
              <span>{cloudSync.authNotice}</span>
            </div>
          )}

          {cloudSync.cloudError && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-500/35 bg-rose-950/30 px-3.5 py-2.5 text-xs text-rose-100">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
              <span>{cloudSync.cloudError}</span>
            </div>
          )}

          <div className="space-y-2.5">
            <button
              type="button"
              onClick={() => void cloudSync.reloadUserSession()}
              className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-500 transition-colors cursor-pointer"
            >
              <RefreshCw className="h-4 w-4" />
              <span>Ho verificato l’email · Entra in NOVA</span>
            </button>

            <button
              type="button"
              onClick={() => void cloudSync.resendVerificationEmail()}
              className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 rounded-xl border border-white/12 bg-[#161E31] px-4 py-2 text-xs font-medium text-[#CBD5E1] hover:bg-[#1E2942] transition-colors cursor-pointer"
            >
              <span>Invia di nuovo il link di verifica</span>
            </button>

            <button
              type="button"
              onClick={() => void cloudSync.signOutUser()}
              className="w-full min-h-[40px] inline-flex items-center justify-center gap-2 rounded-xl border border-white/10 bg-transparent px-4 py-2 text-xs text-[#9BAAC4] hover:text-white transition-colors cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Esci e cambia account</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (isAuthenticatedAccount && cloudSync.user && cloudSync.accountStatus === 'disabled') {
    return (
      <div className="min-h-screen bg-[#0B0F19] text-[#EDF1FA] flex flex-col justify-center px-4 py-8 sm:px-6">
        <div className="mx-auto w-full max-w-md rounded-2xl border border-rose-500/35 bg-[#121826] p-6 sm:p-7 space-y-5">
          <div className="flex items-start gap-3">
            <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-rose-500/15 text-rose-300">
              <ShieldAlert className="h-5 w-5" />
            </span>
            <div>
              <h1 className="text-base font-semibold text-[#EDF1FA]">
                Account disattivato
              </h1>
              <p className="mt-1 text-xs leading-relaxed text-[#9BAAC4]">
                L’accesso per <strong className="text-[#EDF1FA]">{cloudSync.user.email}</strong> è stato momentaneamente disattivato da un amministratore Manager. Contatta il Manager per riattivarlo oppure accedi con un altro account.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void cloudSync.signOutUser()}
            className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#4F6DF5] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#5F7BFF] transition-colors cursor-pointer"
          >
            <LogOut className="h-4 w-4" />
            <span>Esci e cambia account</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#0B0F19] text-[#EDF1FA] flex flex-col">
      {/* 3-Zone Top Bar */}
      <header className="sticky top-0 z-30 h-14 md:h-16 border-b border-white/8 bg-[#0B0F19]/90 backdrop-blur-md">
        <div className="mx-auto flex h-full max-w-6xl items-center justify-between gap-2 sm:gap-5 px-3 sm:px-6">
          {/* Zone 1: NOVA Wordmark + Manager-only Source Code Button */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => navigateTo('home')}
              className="font-display text-lg font-bold tracking-wider text-[#EDF1FA] hover:text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {brain.identity.name || 'NOVA'}
            </button>
            {isManager && (
              <NovaSourceControl
                brain={brain}
                cloudAccountEmail={cloudSync.user?.email || null}
                cloudAccountUid={cloudSync.user?.uid || null}
                cloudSyncStatus={cloudSync.syncStatus}
                lastCloudSyncedAt={cloudSync.lastSyncedAt}
              />
            )}
          </div>

          {/* Zone 2: concise single-line nav links (Desktop) */}
          <nav className="hidden md:flex items-center gap-4 lg:gap-5" aria-label="Navigazione principale">
            {navItems.map((item) => {
              const active = page === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigateTo(item.id)}
                  className={`relative py-1 text-sm font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active ? 'text-white' : 'text-[#9BAAC4] hover:text-[#EDF1FA]'
                  }`}
                >
                  {item.label}
                  {active && (
                    <span className="absolute inset-x-0 -bottom-[17px] h-0.5 bg-[#4F6DF5]" />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: AGGIORNAMENTO + Search + Primary Action + Account/Session Menu */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                setUpdateModalOpen(true);
                void appUpdates.checkForUpdates();
              }}
              title={
                appUpdates.updateAvailable || appUpdates.webUpdateReady
                  ? 'È disponibile un nuovo aggiornamento di Nova'
                  : 'Controlla stato aggiornamenti NOVA'
              }
              className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-2.5 sm:px-3 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                appUpdates.updateAvailable || appUpdates.webUpdateReady
                  ? 'border-emerald-400/70 bg-emerald-600 text-white hover:bg-emerald-500'
                  : 'border-white/12 bg-[#121826] text-[#CBD5E1] hover:border-white/25 hover:text-white'
              }`}
            >
              <ArrowDownCircle className="h-3.5 w-3.5 shrink-0" />
              <span className="hidden sm:inline">AGGIORNAMENTO</span>
            </button>

            <GlobalSearchControl
              brain={brain}
              onNavigateFromSearch={handleNavigateFromSearch}
            />

            {!isInstalled ? (
              <PWAInstallButton compact isManager={isManager} />
            ) : (
              <button
                type="button"
                onClick={() => navigateTo('chat', 'live')}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#4F6DF5] px-3 text-xs sm:text-sm font-medium text-white hover:bg-[#5F7BFF] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Mic className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Voce Live</span>
              </button>
            )}

            {/* Account & Role Menu */}
            <div className="relative" ref={accountMenuRef}>
              <button
                type="button"
                onClick={() => {
                  setAccountMenuOpen((v) => !v);
                  setConfirmClearGuestInMenu(false);
                }}
                aria-expanded={accountMenuOpen}
                aria-label="Menu account e sessione"
                className={`inline-flex h-9 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-semibold transition-colors shrink-0 cursor-pointer ${
                  isGuest
                    ? 'border-emerald-400/50 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25'
                    : isManager
                      ? 'border-[#4F6DF5]/45 bg-[#4F6DF5]/15 text-[#CBD8FF] hover:bg-[#4F6DF5]/25'
                      : 'border-emerald-500/35 bg-emerald-950/30 text-emerald-200 hover:bg-emerald-950/50'
                }`}
              >
                {isGuest ? (
                  <UserCheck className="h-3.5 w-3.5 shrink-0 text-emerald-300" />
                ) : isManager ? (
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                ) : (
                  <UserCheck className="h-3.5 w-3.5 shrink-0" />
                )}
                <span>{isGuest ? 'UTENTE PROVA' : ''}</span>
                {!isGuest && (
                  <span className="hidden sm:inline">{isManager ? 'Manager' : 'Utente'}</span>
                )}
                <ChevronDown className="h-3 w-3 opacity-80" />
              </button>

              {accountMenuOpen && isGuest && (
                <div className="absolute right-0 mt-2 w-80 rounded-xl border border-emerald-400/30 bg-[#121826] p-3.5 shadow-2xl z-50 space-y-3 text-xs">
                  <div className="space-y-1 border-b border-white/8 pb-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[#EDF1FA]">Utente Prova</span>
                      <span className="rounded-md border border-emerald-400/45 bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-200">
                        ANONIMO FIREBASE
                      </span>
                    </div>
                    <p className="text-[11px] text-[#9BAAC4] font-mono truncate">
                      UID: {cloudSync.user?.uid}
                    </p>
                    <p className="text-[10px] text-[#7D8DA8]">
                      Cloud Firestore + Dispositivo ·{' '}
                      {cloudSync.syncStatus === 'syncing'
                        ? 'Sincronizzazione in corso...'
                        : cloudSync.syncStatus === 'error'
                          ? 'Errore sync (copia locale attiva)'
                          : 'Sincronizzato'}
                    </p>
                  </div>

                  <div className="space-y-1.5">
                    <button
                      type="button"
                      onClick={openLinkAccountModal}
                      className="w-full min-h-[36px] flex items-center gap-2 rounded-lg border border-emerald-400/40 bg-emerald-500/15 px-3 py-1.5 text-left font-semibold text-emerald-100 hover:bg-emerald-500/25 cursor-pointer"
                    >
                      <Link2 className="h-3.5 w-3.5 shrink-0 text-emerald-300" />
                      <span>Collega Google o Email (Mantieni dati)</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => void cloudSync.syncNow()}
                      className="w-full min-h-[36px] flex items-center gap-2 rounded-lg border border-white/10 bg-[#0E1420] px-3 py-1.5 text-left text-[#CBD5E1] hover:bg-[#161E31] cursor-pointer"
                    >
                      <Cloud className="h-3.5 w-3.5 shrink-0 text-[#8CA4FF]" />
                      <span>Sincronizza su Firebase Cloud ora</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => navigateTo('memory')}
                      className="w-full min-h-[36px] flex items-center gap-2 rounded-lg border border-white/10 bg-[#0E1420] px-3 py-1.5 text-left text-[#CBD5E1] hover:bg-[#161E31] cursor-pointer"
                    >
                      <Brain className="h-3.5 w-3.5 shrink-0 text-[#8CA4FF]" />
                      <span>Gestisci memoria e archivio</span>
                    </button>

                    {!confirmClearGuestInMenu ? (
                      <button
                        type="button"
                        onClick={() => setConfirmClearGuestInMenu(true)}
                        className="w-full min-h-[36px] flex items-center gap-2 rounded-lg border border-rose-500/30 bg-rose-950/20 px-3 py-1.5 text-left text-rose-200 hover:bg-rose-950/40 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5 shrink-0" />
                        <span>Cancella dati locali dispositivo</span>
                      </button>
                    ) : (
                      <div className="rounded-lg border border-rose-500/40 bg-rose-950/35 p-2.5 space-y-2">
                        <p className="text-[11px] text-rose-100">
                          Eliminare la cache locale su questo dispositivo (NOVA/GUEST/)?
                        </p>
                        <div className="flex gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              void guestVault.clearAllGuestData();
                              setConfirmClearGuestInMenu(false);
                              setAccountMenuOpen(false);
                            }}
                            className="flex-1 rounded-md bg-rose-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-rose-500 cursor-pointer"
                          >
                            Conferma
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmClearGuestInMenu(false)}
                            className="rounded-md border border-white/15 px-2 py-1 text-[11px] text-[#EDF1FA] hover:bg-white/5 cursor-pointer"
                          >
                            Annulla
                          </button>
                        </div>
                      </div>
                    )}

                    <button
                      type="button"
                      onClick={openLinkAccountModal}
                      className="w-full min-h-[36px] flex items-center gap-2 rounded-lg border border-white/10 bg-[#0E1420] px-3 py-1.5 text-left text-[#9BAAC4] hover:text-white cursor-pointer"
                    >
                      <LogOut className="h-3.5 w-3.5 shrink-0" />
                      <span>Cambia account / Accesso Manager</span>
                    </button>
                  </div>
                </div>
              )}

              {accountMenuOpen && !isGuest && (
                <div className="absolute right-0 mt-2 w-72 rounded-xl border border-white/12 bg-[#121826] p-3.5 shadow-2xl z-50 space-y-3 text-xs">
                  <div className="space-y-1 border-b border-white/8 pb-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[#EDF1FA] truncate">
                        {cloudSync.user?.displayName || cloudSync.user?.email}
                      </span>
                      <span
                        className={`rounded-md border px-1.5 py-0.5 text-[10px] font-semibold shrink-0 ${
                          isManager
                            ? 'border-[#4F6DF5]/45 bg-[#4F6DF5]/15 text-[#CBD8FF]'
                            : 'border-emerald-500/40 bg-emerald-950/35 text-emerald-200'
                        }`}
                      >
                        {isManager ? 'MANAGER' : 'UTENTE'}
                      </span>
                    </div>
                    <p className="text-[11px] text-[#9BAAC4] truncate">
                      {cloudSync.user?.email}
                    </p>
                    <p className="text-[10px] text-[#7D8DA8]">
                      Sessione: {cloudSync.keepConnected ? 'Resta collegato' : 'Temporanea'}
                    </p>
                  </div>

                  <div className="space-y-1.5">
                    {isManager && (
                      <button
                        type="button"
                        onClick={() => navigateTo('manager')}
                        className="w-full min-h-[36px] flex items-center gap-2 rounded-lg border border-[#4F6DF5]/35 bg-[#4F6DF5]/10 px-3 py-1.5 text-left font-semibold text-[#CBD8FF] hover:bg-[#4F6DF5]/20 cursor-pointer"
                      >
                        <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                        <span>Apri Pannello Manager</span>
                      </button>
                    )}

                    {cloudSync.user?.email && (
                      <button
                        type="button"
                        onClick={() => {
                          setAccountMenuOpen(false);
                          void cloudSync.sendPasswordReset(cloudSync.user?.email || '');
                        }}
                        className="w-full min-h-[36px] flex items-center gap-2 rounded-lg border border-white/10 bg-[#0E1420] px-3 py-1.5 text-left text-[#CBD5E1] hover:bg-[#161E31] cursor-pointer"
                      >
                        <KeyRound className="h-3.5 w-3.5 shrink-0 text-[#8CA4FF]" />
                        <span>Invia email cambio password</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        setAccountMenuOpen(false);
                        void cloudSync.signOutUser();
                      }}
                      className="w-full min-h-[36px] flex items-center gap-2 rounded-lg border border-rose-500/35 bg-rose-950/25 px-3 py-1.5 text-left font-semibold text-rose-200 hover:bg-rose-950/45 cursor-pointer"
                    >
                      <LogOut className="h-3.5 w-3.5 shrink-0" />
                      <span>Esci / Cambia account (Test)</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 sm:px-6 py-4 sm:py-6 pb-24 md:pb-12">
        {isGuest && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-emerald-400/35 bg-emerald-950/20 px-4 py-2.5 text-xs text-emerald-100">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded-md border border-emerald-400/45 bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold tracking-wide text-emerald-200">
                UTENTE PROVA
              </span>
              <span className="text-[#CBD5E1]">
                Sessione anonima Firebase attiva · Dati salvati su Cloud UID e sul dispositivo ·{' '}
                {cloudSync.syncStatus === 'syncing'
                  ? 'Sincronizzazione...'
                  : cloudSync.syncStatus === 'error'
                    ? 'In attesa di rete per il cloud'
                    : 'Cloud sincronizzato'}
              </span>
            </div>
            <button
              type="button"
              onClick={openLinkAccountModal}
              className="inline-flex min-h-[32px] items-center gap-1.5 rounded-lg border border-emerald-300/45 bg-emerald-500/20 px-3 py-1 text-xs font-semibold text-emerald-100 hover:bg-emerald-500/30 transition-colors cursor-pointer whitespace-nowrap"
            >
              <Link2 className="h-3.5 w-3.5" />
              <span>Collega Google o Email</span>
            </button>
          </div>
        )}

        {isGuest && guestVault.status.lastError && (
          <div className="mb-4 flex items-start gap-2 rounded-xl border border-rose-500/40 bg-rose-950/30 px-4 py-3 text-xs text-rose-100">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
            <span>{guestVault.status.lastError}</span>
          </div>
        )}
        {appUpdates.updateAvailable && appUpdates.approvedRelease && (
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-500/45 bg-emerald-950/35 px-4 py-3 text-xs text-emerald-100">
            <div className="flex items-center gap-2 font-medium">
              <ArrowDownCircle className="h-4 w-4 shrink-0 text-emerald-400" />
              <span>
                È disponibile un nuovo aggiornamento di Nova (v{appUpdates.approvedRelease.versionName})
              </span>
            </div>
            <button
              type="button"
              onClick={() => setUpdateModalOpen(true)}
              className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 transition-colors cursor-pointer whitespace-nowrap"
            >
              Apri aggiornamento
            </button>
          </div>
        )}

        {appUpdates.postUpdateMessage && (
          <div className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-emerald-500/40 bg-emerald-950/25 px-4 py-2.5 text-xs text-emerald-100">
            <span>{appUpdates.postUpdateMessage}</span>
            <button
              type="button"
              onClick={appUpdates.dismissPostUpdateMessage}
              className="font-semibold text-emerald-300 hover:underline cursor-pointer shrink-0"
            >
              Chiudi
            </button>
          </div>
        )}

        {/* Quick Left (Chat History) & Right (Projects) Drawer Bar */}
        <div className="mb-5 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setLeftHistoryOpen(true)}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-white/12 bg-[#121826] px-3.5 py-2 text-xs font-medium text-[#CBD5E1] transition-colors hover:border-[#4F6DF5]/60 hover:bg-[#182135] hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
          >
            <PanelLeftOpen className="h-4 w-4 text-[#8CA4FF]" />
            <span>Cronologia</span>
            <span className="text-[#7D8DA8] tabular-nums">({brain.chatSessions?.length || 1})</span>
          </button>

          <button
            type="button"
            onClick={() => setRightProjectsOpen(true)}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-white/12 bg-[#121826] px-3.5 py-2 text-xs font-medium text-[#CBD5E1] transition-colors hover:border-[#4F6DF5]/60 hover:bg-[#182135] hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span>Progetti</span>
            <span className="text-[#7D8DA8] tabular-nums">({brain.projects.length})</span>
            <PanelRightOpen className="h-4 w-4 text-[#8CA4FF]" />
          </button>
        </div>

        {page === 'home' && (
          <HomeView
            brain={brain}
            cloudAccountEmail={isGuest ? null : cloudSync.user?.email || null}
            cloudAccountUid={cloudSync.user?.uid || null}
            isManager={isManager}
            isGuest={isGuest}
            userCanUseBuilderPreview={userCanUseBuilderPreview}
            onApprovedReleasePublished={appUpdates.checkForUpdates}
            appProjectsCount={appBuilder.projects.length}
            technicalEntriesCount={technicalKnowledge.entries.length}
            onNavigate={(p) => navigateTo(p)}
            onOpenVoice={() => navigateTo('chat', 'live')}
            onSwitchToManager={isGuest ? openLinkAccountModal : undefined}
          />
        )}

        {isManager && page === 'manager' && cloudSync.user && (
          <ManagerDashboardView
            currentUser={cloudSync.user}
            roleSource={cloudSync.roleSource}
            identity={brain.identity}
            globalConfig={cloudSync.globalConfig}
            requestedTab={managerRequestedTab}
            onRequestedTabHandled={() => setManagerRequestedTab(null)}
            onUpdateIdentity={updateIdentity}
            onRefreshGlobalConfig={cloudSync.refreshGlobalConfig}
            onApprovedReleasePublished={appUpdates.checkForUpdates}
            onSignOutForTest={cloudSync.signOutUser}
          />
        )}

        {page === 'chat' && (
          <ChatView
            brain={brain}
            initialMode={chatMode}
            focusMessageId={focusMessageId}
            draftPrompt={draftChatPrompt}
            onConsumeDraftPrompt={() => setDraftChatPrompt(null)}
            onNewChat={() => {
              setFocusMessageId(null);
              createNewChat();
            }}
            onTogglePinChat={togglePinChat}
            onAppendMessage={appendMessage}
            onUpdateMessage={updateMessageById}
            onClearConversations={clearActiveChatMessages}
            onSaveMemory={addMemory}
            onCacheEmbeddings={cacheMemoryEmbeddings}
            localPreferences={isGuest ? guestVault.preferences : privateVault.localPreferences}
            onUpdateLocalPreferences={
              isGuest ? guestVault.updatePreferences : privateVault.updateLocalPreferences
            }
            onGetCrossChatMemories={(query, chatId) =>
              universalMemory.getCrossChatMemoriesForRequest(query, chatId, 5)
            }
            onFindUniversalChatHits={(query, chatId) =>
              universalMemory.searchChats(query, { excludeChatId: chatId, limit: 3 })
            }
            onLaunchAppBuilder={
              isGuest || (!isManager && !userCanUseBuilderPreview)
                ? undefined
                : (handoff) => {
                    void appBuilder.handleHandoffFromBrain(handoff);
                    navigateTo('app_builder');
                  }
            }
          />
        )}

        {!isGuest && page === 'app_builder' && (isManager || userCanUseBuilderPreview) && (
          <AppBuilderView
            isManager={isManager}
            loaded={appBuilder.loaded}
            projects={appBuilder.projects}
            activeProject={appBuilder.activeProject}
            selectedFilePath={appBuilder.selectedFilePath}
            onSelectFile={appBuilder.setSelectedFilePath}
            pipelineSteps={appBuilder.pipelineSteps}
            isBuilding={appBuilder.isBuilding}
            builderError={appBuilder.builderError}
            sandboxHtml={appBuilder.sandboxHtml}
            previewActive={appBuilder.previewActive}
            previewNonce={appBuilder.previewNonce}
            consoleLogs={appBuilder.consoleLogs}
            runtimeErrors={appBuilder.runtimeErrors}
            previewReadyDomBytes={appBuilder.previewReadyDomBytes}
            lastHighlightedKnowledgeIds={appBuilder.lastHighlightedKnowledgeIds}
            knowledgeEntries={technicalKnowledge.entries}
            knowledgeLoaded={technicalKnowledge.loaded}
            onAddKnowledgeEntry={technicalKnowledge.addKnowledgeEntry}
            onUpdateKnowledgeEntry={technicalKnowledge.updateKnowledgeEntry}
            onDeleteKnowledgeEntry={technicalKnowledge.deleteKnowledgeEntry}
            onCreateProject={appBuilder.createProject}
            onSelectProject={appBuilder.selectProject}
            onDeleteProject={appBuilder.deleteProject}
            onUpdateFile={appBuilder.updateProjectFile}
            onCreateFile={appBuilder.createProjectFile}
            onRenameFile={appBuilder.renameProjectFile}
            onDeleteFile={appBuilder.deleteProjectFile}
            onSearchInProject={appBuilder.searchInActiveProject}
            onRunWorkspaceTool={appBuilder.runWorkspaceTool}
            onCompileAndRun={appBuilder.compileAndRunPreview}
            onStartPreview={appBuilder.startPreview}
            onStopPreview={appBuilder.stopPreview}
            onSaveVersion={appBuilder.saveManualVersion}
            onRestoreVersion={appBuilder.restoreVersion}
            onApplyOfflineTemplate={appBuilder.applyOfflineVerifiedTemplate}
            onSendPrompt={(prompt) => appBuilder.sendBuilderPrompt(prompt)}
            onExportZip={appBuilder.exportZip}
            onSetViewport={appBuilder.setPreviewViewport}
            onRerunPreview={appBuilder.rerunPreview}
            onAskCentralBrain={(prompt) => {
              createNewChat(`Consulenza app: ${appBuilder.activeProject.meta.name}`);
              setFocusMessageId(null);
              setDraftChatPrompt(prompt);
              setChatMode('text');
              setPage('chat');
            }}
          />
        )}

        {isManager && page === 'code' && (
          <CodeLabView
            brain={brain}
            isManager={isManager}
            onUpdateCodeState={setCodeState}
            onPushSnapshot={pushCodeSnapshot}
            onSavePrivateFile={privateVault.saveUserFile}
          />
        )}

        {page === 'photo' && (
          <PhotoLabView
            brain={brain}
            onSavePhotoRequest={setPhotoRequest}
            onSavePrivateFile={
              isGuest
                ? ({ name, mimeType, data, encoding }) =>
                    guestVault.saveAttachment({
                      name,
                      mimeType,
                      data,
                      encoding,
                      source: 'photo_lab',
                    })
                : privateVault.saveUserFile
            }
          />
        )}

        {page === 'projects' && (
          <ProjectsView
            brain={brain}
            onAddProject={addProject}
            onDeleteProject={deleteProject}
            onAddTask={addTask}
            onToggleTask={toggleTask}
            onDeleteTask={deleteTask}
          />
        )}

        {page === 'memory' && (
          <MemoryView
            isManager={isManager}
            isGuest={isGuest}
            onSwitchToManager={isGuest ? openLinkAccountModal : undefined}
            guestVault={
              isGuest
                ? {
                    status: guestVault.status,
                    attachments: guestVault.attachments,
                    onSaveAttachment: guestVault.saveAttachment,
                    onRemoveAttachment: guestVault.removeAttachment,
                    onExportAttachment: guestVault.exportAttachment,
                    onExportArchive: guestVault.exportArchive,
                    onClearAllGuestData: guestVault.clearAllGuestData,
                  }
                : undefined
            }
            brain={brain}
            initialSearchQuery={memoryFilterHint}
            cloudSync={{
              user: cloudSync.user,
              authReady: cloudSync.authReady,
              syncStatus: cloudSync.syncStatus,
              lastSyncedAt: cloudSync.lastSyncedAt,
              cloudError: cloudSync.cloudError,
              onSignIn: cloudSync.signInWithGoogle,
              onSignOut: exitGuestToLoginScreen,
              onSyncNow: cloudSync.syncNow,
              onPullFromCloud: cloudSync.pullFromCloud,
            }}
            privateVault={{
              vaultStatus: {
                ...privateVault.vaultStatus,
                storageWarning,
              },
              localPreferences: privateVault.localPreferences,
              workNotes: privateVault.workNotes,
              savedFiles: privateVault.savedFiles,
              syncSettings: privateVault.syncSettings,
              onAddWorkNote: privateVault.addWorkNote,
              onDeleteWorkNote: privateVault.deleteWorkNote,
              onSaveUserFile: privateVault.saveUserFile,
              onDeleteUserFile: privateVault.deleteUserFile,
              onExportUserFile: privateVault.exportUserFile,
              onExportPreMigrationBackup: privateVault.exportPreMigrationBackup,
              onRestorePreMigrationBackup: privateVault.validateAndRestorePreMigrationBackup,
            }}
            onUpdateIdentity={updateIdentity}
            onAddMemory={addMemory}
            onDeleteMemory={deleteMemory}
            onExportJson={exportJson}
            onImportJson={validateAndImportJson}
            technicalKnowledge={
              isGuest
                ? undefined
                : {
                    entries: technicalKnowledge.entries,
                    loaded: technicalKnowledge.loaded,
                    onAddEntry: technicalKnowledge.addKnowledgeEntry,
                    onUpdateEntry: technicalKnowledge.updateKnowledgeEntry,
                    onDeleteEntry: technicalKnowledge.deleteKnowledgeEntry,
                    onResetBaseline: technicalKnowledge.resetToVerifiedBaseline,
                  }
            }
            universalMemory={{
              loaded: universalMemory.loaded,
              entries: universalMemory.entries,
              excludedChatIds: universalMemory.excludedChatIds,
              derivedNotes: universalMemory.derivedNotes,
              onSearchChats: universalMemory.searchChats,
              onGetProjectTimeline: universalMemory.getProjectTimeline,
              onToggleChatExclusion: universalMemory.toggleChatExclusion,
              onUpdateDerivedNote: universalMemory.updateDerivedNote,
              onMarkNotePromoted: universalMemory.markDerivedNotePromoted,
              onDeleteDerivedNote: universalMemory.deleteDerivedNote,
            }}
            onJumpToChat={(chatId) => {
              selectChat(chatId);
              setFocusMessageId(null);
              setChatMode('text');
              setPage('chat');
            }}
          />
        )}
      </main>

      {/* Mobile Bottom Tab Bar (Thumb Zone) */}
      <nav
        className={`fixed bottom-0 left-0 right-0 z-40 grid ${mobileNavGridClass} border-t border-white/10 bg-[#0B0F19]/95 backdrop-blur-md pb-safe md:hidden`}
        aria-label="Menu mobile"
      >
        {navItems.map((item) => {
          const active = page === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => navigateTo(item.id)}
              className={`flex min-h-[56px] flex-col items-center justify-center gap-1 px-0.5 py-1.5 transition-colors cursor-pointer ${
                active ? 'text-[#8CA4FF]' : 'text-[#9BAAC4]'
              }`}
            >
              {item.icon}
              <span className="text-[10px] font-medium leading-none truncate max-w-full">
                {item.label}
              </span>
            </button>
          );
        })}
      </nav>

      <ChatHistoryDrawer
        isOpen={leftHistoryOpen}
        onClose={() => setLeftHistoryOpen(false)}
        brain={brain}
        excludedChatIds={universalMemory.excludedChatIds}
        onToggleExcludeChat={(chatId) => void universalMemory.toggleChatExclusion(chatId)}
        onNewChat={() => {
          createNewChat();
          setFocusMessageId(null);
          setChatMode('text');
          setPage('chat');
        }}
        onSelectChat={(chatId, msgId) => {
          selectChat(chatId);
          setFocusMessageId(msgId || null);
          setChatMode('text');
          setPage('chat');
        }}
        onTogglePinChat={togglePinChat}
        onDeleteChat={deleteChatSession}
        onClearUnpinnedChats={clearConversations}
      />

      <ProjectsDrawer
        isOpen={rightProjectsOpen}
        onClose={() => setRightProjectsOpen(false)}
        brain={brain}
        onAddProject={addProject}
        onDeleteProject={deleteProject}
        onToggleTask={toggleTask}
        onOpenProjectsPage={() => navigateTo('projects')}
        onAskNovaAboutProject={(projectName, description) => {
          createNewChat(`Progetto: ${projectName}`);
          setFocusMessageId(null);
          setDraftChatPrompt(
            description
              ? `Parliamo del mio progetto "${projectName}" (${description}). Quali sono i prossimi passi migliori?`
              : `Aiutami ad organizzare i prossimi passi per il progetto "${projectName}".`
          );
          setChatMode('text');
          setPage('chat');
        }}
      />

      <UpdateCenterModal
        isOpen={updateModalOpen}
        onClose={() => setUpdateModalOpen(false)}
        installedVersion={appUpdates.installedVersion}
        approvedRelease={appUpdates.approvedRelease}
        webLatestRelease={appUpdates.webLatestRelease}
        updateAvailable={appUpdates.updateAvailable}
        isChecking={appUpdates.isChecking}
        installStatus={appUpdates.installStatus}
        downloadProgress={appUpdates.downloadProgress}
        installError={appUpdates.installError}
        postUpdateMessage={appUpdates.postUpdateMessage}
        onDismissPostUpdate={appUpdates.dismissPostUpdateMessage}
        onCheckNow={appUpdates.checkForUpdates}
        onStartUpdate={appUpdates.startInAppUpdate}
        onApplyWebUpdate={appUpdates.applyWebUpdate}
        onOpenUnknownSourcesSettings={appUpdates.openUnknownSourcesSettings}
        onResetState={appUpdates.resetInstallState}
        lastCheckedAt={appUpdates.lastCheckedAt}
        webUpdateReady={appUpdates.webUpdateReady}
        isApplyingWebUpdate={appUpdates.isApplyingWebUpdate}
        isManager={isManager}
        onOpenManagerUpdates={() => {
          setUpdateModalOpen(false);
          setManagerRequestedTab('updates');
          navigateTo('manager');
        }}
      />

      {/* Modal: Account Upgrade (Link Anonymous UID -> Google/Email) or Switch Account */}
      {linkAccountModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4 overflow-y-auto">
          <div className="w-full max-w-md rounded-2xl border border-white/12 bg-[#121826] p-6 space-y-4 shadow-2xl my-auto">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-300">
                  <Link2 className="h-5 w-5" />
                </span>
                <div>
                  <h3 className="text-base font-semibold text-[#EDF1FA]">
                    Collega un account al tuo profilo Prova
                  </h3>
                  <p className="text-[11px] font-mono text-[#7D8DA8]">
                    UID attivo: {cloudSync.user?.uid}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setLinkAccountModalOpen(false)}
                className="rounded-lg p-1 text-[#7D8DA8] hover:bg-white/5 hover:text-white cursor-pointer"
                aria-label="Chiudi"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="rounded-xl border border-emerald-400/25 bg-emerald-950/20 p-3.5 text-xs leading-relaxed text-[#CBD5E1] space-y-1">
              <p>
                Collegando <strong className="text-emerald-200">Google</strong> o{' '}
                <strong className="text-emerald-200">Email e Password</strong> a questa sessione, mantieni esattamente lo stesso UID Firebase: tutte le tue chat, memorie, progetti e preferenze restano intatti e accessibili da altri dispositivi.
              </p>
            </div>

            {(linkLocalError || cloudSync.cloudError) && (
              <div className="flex items-start gap-2 rounded-xl border border-rose-500/35 bg-rose-950/30 px-3.5 py-2.5 text-xs text-rose-100">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
                <span>{linkLocalError || cloudSync.cloudError}</span>
              </div>
            )}

            {linkLocalSuccess && (
              <div className="flex items-start gap-2 rounded-xl border border-emerald-500/35 bg-emerald-950/30 px-3.5 py-2.5 text-xs text-emerald-100">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                <span>{linkLocalSuccess}</span>
              </div>
            )}

            <div className="space-y-2.5">
              <button
                type="button"
                disabled={cloudSync.linkingAccount}
                onClick={() => void handleLinkWithGoogleClick()}
                className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-500 transition-colors cursor-pointer disabled:opacity-60"
              >
                {cloudSync.linkingAccount && !linkEmailExpanded ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <KeyRound className="h-4 w-4" />
                )}
                <span>Collega account Google (mantieni dati)</span>
              </button>

              <button
                type="button"
                disabled={cloudSync.linkingAccount}
                onClick={() => {
                  setLinkLocalError(null);
                  setLinkEmailExpanded((v) => !v);
                }}
                className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 rounded-xl border border-white/14 bg-[#161E31] px-4 py-2 text-xs font-semibold text-[#EDF1FA] hover:bg-[#1E2942] transition-colors cursor-pointer"
              >
                <Mail className="h-4 w-4 text-[#8CA4FF]" />
                <span>
                  {linkEmailExpanded
                    ? 'Nascondi modulo Email e Password'
                    : 'Collega Email e Password (mantieni dati)'}
                </span>
              </button>
            </div>

            {linkEmailExpanded && (
              <form
                onSubmit={(e) => void handleLinkWithEmailSubmit(e)}
                className="rounded-xl border border-white/10 bg-[#0E1420] p-3.5 space-y-2.5"
              >
                <input
                  type="text"
                  value={linkDisplayName}
                  onChange={(e) => setLinkDisplayName(e.target.value)}
                  placeholder="Nome visualizzato (opzionale)"
                  className="min-h-[40px] w-full rounded-lg border border-white/12 bg-[#121826] px-3 py-2 text-xs text-[#EDF1FA] placeholder:text-[#64748B] focus:border-[#4F6DF5] focus:outline-none"
                />
                <input
                  type="email"
                  required
                  value={linkEmail}
                  onChange={(e) => setLinkEmail(e.target.value)}
                  placeholder="Nuova email da associare"
                  className="min-h-[40px] w-full rounded-lg border border-white/12 bg-[#121826] px-3 py-2 text-xs text-[#EDF1FA] placeholder:text-[#64748B] focus:border-[#4F6DF5] focus:outline-none"
                />
                <input
                  type="password"
                  required
                  value={linkPassword}
                  onChange={(e) => setLinkPassword(e.target.value)}
                  placeholder="Password (min. 6 caratteri)"
                  className="min-h-[40px] w-full rounded-lg border border-white/12 bg-[#121826] px-3 py-2 text-xs text-[#EDF1FA] placeholder:text-[#64748B] focus:border-[#4F6DF5] focus:outline-none"
                />
                <input
                  type="password"
                  required
                  value={linkPasswordConfirm}
                  onChange={(e) => setLinkPasswordConfirm(e.target.value)}
                  placeholder="Conferma password"
                  className="min-h-[40px] w-full rounded-lg border border-white/12 bg-[#121826] px-3 py-2 text-xs text-[#EDF1FA] placeholder:text-[#64748B] focus:border-[#4F6DF5] focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={cloudSync.linkingAccount}
                  className="w-full min-h-[40px] inline-flex items-center justify-center gap-2 rounded-lg bg-[#4F6DF5] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#5F7BFF] cursor-pointer disabled:opacity-60"
                >
                  {cloudSync.linkingAccount ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <CheckCircle2 className="h-3.5 w-3.5" />
                  )}
                  <span>Conferma e collega Email</span>
                </button>
              </form>
            )}

            <div className="border-t border-white/10 pt-3.5 space-y-2.5">
              <p className="text-[11px] leading-relaxed text-[#9BAAC4]">
                Vuoi entrare invece con un account già esistente o come <strong className="text-[#CBD8FF]">Manager</strong> senza collegare questa sessione anonima?
              </p>
              <div className="flex flex-wrap justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setLinkAccountModalOpen(false)}
                  className="min-h-[38px] rounded-xl border border-white/12 bg-[#0E1420] px-3.5 py-2 text-xs font-medium text-[#CBD5E1] hover:bg-white/5 cursor-pointer"
                >
                  Resta Utente Prova
                </button>
                <button
                  type="button"
                  onClick={() => void exitGuestToLoginScreen()}
                  className="min-h-[38px] inline-flex items-center gap-1.5 rounded-xl border border-[#4F6DF5]/40 bg-[#4F6DF5]/15 px-3.5 py-2 text-xs font-semibold text-[#CBD8FF] hover:bg-[#4F6DF5]/25 cursor-pointer"
                >
                  <LogIn className="h-3.5 w-3.5" />
                  <span>Esci e vai al login Account / Manager</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      <OfflineIndicator />
    </div>
  );
}
