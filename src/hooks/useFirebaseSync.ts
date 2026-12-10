import { useCallback, useEffect, useRef, useState } from 'react';
import {
  browserLocalPersistence,
  browserSessionPersistence,
  createUserWithEmailAndPassword,
  EmailAuthProvider,
  getRedirectResult,
  indexedDBLocalPersistence,
  linkWithCredential,
  linkWithPopup,
  linkWithRedirect,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  setPersistence,
  signInAnonymously,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  updateProfile,
  type User,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type WriteBatch,
} from 'firebase/firestore';
import {
  OperationType,
  auth,
  db,
  formatFirebaseAuthError,
  getActiveAuthHostname,
  googleProvider,
  handleFirestoreError,
} from '../firebase';
import type {
  ChatModelChoice,
  CodeLanguage,
  NovaAccountStatus,
  NovaBrain,
  NovaChatSession,
  NovaGlobalConfig,
  NovaLocalPreferences,
  NovaMemory,
  NovaMessage,
  NovaProject,
  NovaSignupPolicy,
  NovaTask,
  NovaUserRole,
  VoiceName,
} from '../types/nova';
import { normalizeBrainChatSessions } from './useNovaBrain';
import { apiUrl, isNativeAndroid, isNativePlatform } from '../utils/platform';
import { trackFirestoreQuotaOp } from '../utils/firebaseQuotaTracker';

export type CloudSyncStatus = 'idle' | 'syncing' | 'synced' | 'error';
export type { NovaUserRole, NovaAccountStatus };
export type NovaRoleSource =
  | 'custom_claim'
  | 'owner_bootstrap'
  | 'firestore_admin'
  | 'directory'
  | 'anonymous_guest'
  | 'default_user';

const PRIMARY_OWNER_EMAIL = 'darksilv3r.marvel@gmail.com';
const KEEP_CONNECTED_STORAGE_KEY = 'NOVA_KEEP_CONNECTED';

export function readKeepConnectedPreference(): boolean {
  try {
    const raw = localStorage.getItem(KEEP_CONNECTED_STORAGE_KEY);
    if (raw === 'false') return false;
    return true;
  } catch {
    return true;
  }
}

export function saveKeepConnectedPreference(value: boolean): void {
  try {
    localStorage.setItem(KEEP_CONNECTED_STORAGE_KEY, value ? 'true' : 'false');
  } catch {
    // ignore storage failures
  }
}

const VALID_VOICES: VoiceName[] = ['Kore', 'Zephyr', 'Puck', 'Charon', 'Fenrir'];
const VALID_LANGUAGES: CodeLanguage[] = ['HTML', 'JavaScript', 'CSS', 'Python', 'JSON'];
const VALID_STATUSES: Array<'attivo' | 'in pausa' | 'completato'> = [
  'attivo',
  'in pausa',
  'completato',
];
const VALID_MODELS: ChatModelChoice[] = [
  'auto',
  'gemini-4-hydrogen',
  'gemini-3.1-flash-lite',
];

function isValidFirestoreId(id: unknown): id is string {
  return typeof id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(id);
}

function sanitizeDocId(raw: string | undefined, fallbackPrefix: string, index: number): string {
  const cleaned = (raw || '')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 120);
  if (cleaned.length >= 1) return cleaned;
  return `${fallbackPrefix}_${index}`;
}

function clampStr(val: unknown, max: number, fallback = ''): string {
  const str = typeof val === 'string' ? val : fallback;
  return str.slice(0, max);
}

export function canUserCloudSync(targetUser: User | null | undefined): targetUser is User {
  return Boolean(targetUser && (targetUser.isAnonymous || targetUser.emailVerified));
}

function getCurrentUsagePlatform(): 'web' | 'android' | 'pwa' {
  if (isNativeAndroid() || isNativePlatform()) return 'android';
  if (typeof window !== 'undefined' && window.matchMedia?.('(display-mode: standalone)').matches) {
    return 'pwa';
  }
  return 'web';
}

function buildProfilePayload(user: User, brain: NovaBrain, includeCreatedAt: boolean) {
  const voice: VoiceName = VALID_VOICES.includes(brain.identity.voiceName || 'Kore')
    ? (brain.identity.voiceName || 'Kore')
    : 'Kore';
  const language: CodeLanguage = VALID_LANGUAGES.includes(brain.language)
    ? brain.language
    : 'HTML';
  const fallbackEmail = `${sanitizeDocId(user.uid, 'user', 0)}@guest.nova.local`;

  const base: Record<string, unknown> = {
    ownerId: user.uid,
    email: clampStr(user.email || fallbackEmail, 320, fallbackEmail) || fallbackEmail,
    displayName: clampStr(
      user.displayName || (user.isAnonymous ? 'Utente Prova' : ''),
      120
    ),
    identityName: clampStr(brain.identity.name.trim() || 'NOVA', 80, 'NOVA') || 'NOVA',
    personality: clampStr(brain.identity.personality || '', 1000),
    voiceName: voice,
    code: clampStr(brain.code || '', 200000),
    filename:
      clampStr(brain.filename.trim() || 'mio_progetto.html', 120, 'mio_progetto.html') ||
      'mio_progetto.html',
    language,
    photoRequest: clampStr(brain.photoRequest || '', 1000),
    updatedAt: serverTimestamp(),
  };

  if (isValidFirestoreId(brain.activeChatId)) {
    base.activeChatId = brain.activeChatId;
  }

  if (includeCreatedAt) {
    base.createdAt = serverTimestamp();
  }
  return base;
}

function normalizePreferencesForCloud(
  prefs?: NovaLocalPreferences
): Omit<NovaLocalPreferences, 'updatedAt'> {
  return {
    preferredModel:
      prefs && VALID_MODELS.includes(prefs.preferredModel) ? prefs.preferredModel : 'auto',
    autoSpeak: Boolean(prefs?.autoSpeak),
    autoSwitchOn503: prefs ? prefs.autoSwitchOn503 !== false : true,
    dictationLanguage:
      clampStr((prefs?.dictationLanguage || 'it-IT').trim(), 32, 'it-IT') || 'it-IT',
  };
}

export function computeCoreCloudSignature(
  b: NovaBrain,
  prefs?: NovaLocalPreferences,
  isAnon = false
): string {
  const normPrefs = normalizePreferencesForCloud(prefs);
  return JSON.stringify({
    identity: b.identity,
    memories: b.memories.slice(0, 200).map((m) => ({
      id: m.id,
      text: m.text,
      category: m.category,
      date: m.date,
    })),
    projects: b.projects.slice(0, 100),
    tasks: b.tasks.slice(0, 150),
    chatSessions: (b.chatSessions || []).slice(0, 60).map((s) => ({
      id: s.id,
      title: s.title,
      lastActivityAt: s.lastActivityAt,
      pinned: Boolean(s.pinned),
    })),
    conversations: b.conversations.slice(-140).map((m, i) => ({
      id: m.id || `msg_${i}`,
      chatId: m.chatId || '',
      role: m.role,
      text: m.text,
      date: m.date,
      modelUsed: m.modelUsed || '',
      isError: Boolean(m.isError),
    })),
    activeChatId: b.activeChatId || '',
    code: b.code,
    filename: b.filename,
    language: b.language,
    photoRequest: b.photoRequest,
    prefs: normPrefs,
    isAnon,
  });
}

export function useFirebaseSync(
  brain: NovaBrain,
  onApplyCloudBrain: (next: NovaBrain) => void,
  localPreferences?: NovaLocalPreferences,
  onApplyCloudPreferences?: (prefs: NovaLocalPreferences) => void
) {
  const [user, setUser] = useState<User | null>(null);
  const [emailVerified, setEmailVerified] = useState(false);
  const [authReady, setAuthReady] = useState(false);
  const [userRole, setUserRole] = useState<NovaUserRole | null>(null);
  const [roleSource, setRoleSource] = useState<NovaRoleSource | null>(null);
  const [accountStatus, setAccountStatus] = useState<NovaAccountStatus>('active');
  const [roleLoading, setRoleLoading] = useState(false);
  const [anonymousSigningIn, setAnonymousSigningIn] = useState(false);
  const [linkingAccount, setLinkingAccount] = useState(false);
  const [globalConfig, setGlobalConfig] = useState<NovaGlobalConfig | null>(null);
  const [signupPolicy, setSignupPolicy] = useState<NovaSignupPolicy>({
    allowPublicSignup: true,
    maintenanceNotice: null,
  });
  const [keepConnected, setKeepConnectedState] = useState<boolean>(() =>
    readKeepConnectedPreference()
  );
  const [syncStatus, setSyncStatus] = useState<CloudSyncStatus>('idle');
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [cloudError, setCloudError] = useState<string | null>(null);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  const setKeepConnected = useCallback((nextValue: boolean) => {
    setKeepConnectedState(nextValue);
    saveKeepConnectedPreference(nextValue);
  }, []);

  const brainRef = useRef(brain);
  brainRef.current = brain;

  const preferencesRef = useRef(localPreferences);
  preferencesRef.current = localPreferences;

  const isPullingRef = useRef(false);
  const skipNextAutoPushRef = useRef(false);
  const lastPushedSignatureRef = useRef<string>('');
  const lastSyncedDocHashesRef = useRef<Map<string, string>>(new Map());
  const activeHashUidRef = useRef<string | null>(null);
  const syncQueueRef = useRef<Promise<void>>(Promise.resolve());
  const userRoleRef = useRef<NovaUserRole | null>(userRole);
  userRoleRef.current = userRole;

  const enqueueSyncOp = useCallback(<T,>(task: () => Promise<T>): Promise<T> => {
    const run = syncQueueRef.current.then(task, task);
    syncQueueRef.current = run.then(
      () => undefined,
      () => undefined
    );
    return run;
  }, []);

  // Load public signup policy & optional maintenance notice (works before sign-in)
  useEffect(() => {
    let active = true;
    void fetch(apiUrl('/api/public/signup-policy'), { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: NovaSignupPolicy | null) => {
        if (!active || !data) return;
        setSignupPolicy({
          allowPublicSignup: data.allowPublicSignup !== false,
          maintenanceNotice: data.maintenanceNotice || null,
        });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const applyGlobalConfigToNonManager = useCallback(
    (cfg: NovaGlobalConfig, resolvedRole: NovaUserRole) => {
      if (resolvedRole === 'MANAGER') return;
      const current = brainRef.current;
      const nextVoice = VALID_VOICES.includes(cfg.voiceName)
        ? cfg.voiceName
        : current.identity.voiceName || 'Kore';
      const nextName = cfg.identityName?.trim() || current.identity.name || 'NOVA';
      const nextPersonality =
        typeof cfg.personality === 'string' && cfg.personality.length > 0
          ? cfg.personality
          : current.identity.personality;

      if (
        current.identity.name !== nextName ||
        current.identity.personality !== nextPersonality ||
        current.identity.voiceName !== nextVoice
      ) {
        skipNextAutoPushRef.current = true;
        onApplyCloudBrain({
          ...current,
          identity: {
            name: nextName,
            personality: nextPersonality,
            voiceName: nextVoice,
          },
          updatedAt: new Date().toISOString(),
        });
      }
    },
    [onApplyCloudBrain]
  );

  const refreshGlobalConfig = useCallback(
    async (targetUser?: User | null, resolvedRole?: NovaUserRole) => {
      const currentUser = targetUser ?? auth.currentUser;
      if (!currentUser || currentUser.isAnonymous) return null;
      let loadedCfg: NovaGlobalConfig | null = null;

      if (currentUser.emailVerified) {
        try {
          const cfgSnap = await getDoc(doc(db, 'appConfig', 'globalSettings'));
          trackFirestoreQuotaOp('appConfig', 'read', 1);
          if (cfgSnap.exists()) {
            const d = cfgSnap.data();
            loadedCfg = {
              identityName: String(d.identityName || 'NOVA'),
              personality: String(d.personality || ''),
              voiceName: VALID_VOICES.includes(d.voiceName) ? d.voiceName : 'Kore',
              allowPublicSignup: d.allowPublicSignup !== false,
              userCanUseCodePreview: Boolean(d.userCanUseCodePreview),
              userCanUseBuilderPreview: d.userCanUseBuilderPreview !== false,
              maintenanceNotice: String(d.maintenanceNotice || ''),
              updatedByUid: typeof d.updatedByUid === 'string' ? d.updatedByUid : undefined,
            };
          }
        } catch {
          // fallback to backend endpoint
        }
      }

      if (!loadedCfg) {
        try {
          const token = await currentUser.getIdToken();
          const resp = await fetch(apiUrl('/api/app-config'), {
            cache: 'no-store',
            headers: { Authorization: `Bearer ${token}` },
          });
          if (resp.ok) {
            const data = (await resp.json()) as { config?: NovaGlobalConfig };
            if (data.config) loadedCfg = data.config;
          }
        } catch {
          // ignore
        }
      }

      if (loadedCfg) {
        setGlobalConfig(loadedCfg);
        setSignupPolicy({
          allowPublicSignup: loadedCfg.allowPublicSignup !== false,
          maintenanceNotice: loadedCfg.maintenanceNotice || null,
        });
        applyGlobalConfigToNonManager(loadedCfg, resolvedRole || userRoleRef.current || 'USER');
      }
      return loadedCfg;
    },
    [applyGlobalConfigToNonManager]
  );

  const refreshVerifiedRole = useCallback(
    async (targetUser: User | null): Promise<{ role: NovaUserRole; status: NovaAccountStatus }> => {
      if (!targetUser) {
        setUserRole(null);
        setRoleSource(null);
        setAccountStatus('active');
        setRoleLoading(false);
        return { role: 'USER', status: 'active' };
      }

      if (targetUser.isAnonymous) {
        // Strict isolation: anonymous sessions are ALWAYS standard USER and never promoted to MANAGER.
        setUserRole('USER');
        setRoleSource('anonymous_guest');
        setAccountStatus('active');
        setRoleLoading(false);
        return { role: 'USER', status: 'active' };
      }

      setRoleLoading(true);
      let resolvedRole: NovaUserRole = 'USER';
      let resolvedSource: NovaRoleSource = 'default_user';
      let resolvedStatus: NovaAccountStatus = 'active';

      let backendResolved = false;
      try {
        const token = await targetUser.getIdToken();
        try {
          const resp = await fetch(apiUrl('/api/auth/me'), {
            cache: 'no-store',
            headers: {
              Authorization: `Bearer ${token}`,
            },
          });
          if (resp.status === 403) {
            const errData = (await resp.json().catch(() => ({}))) as { code?: string };
            if (errData.code === 'ACCOUNT_DISABLED') {
              setUserRole('USER');
              setRoleSource('directory');
              setAccountStatus('disabled');
              setRoleLoading(false);
              return { role: 'USER', status: 'disabled' };
            }
          }
          if (resp.ok) {
            const data = (await resp.json()) as {
              role?: NovaUserRole;
              roleSource?: NovaRoleSource;
              accountStatus?: NovaAccountStatus;
            };
            resolvedRole = data.role === 'MANAGER' ? 'MANAGER' : 'USER';
            resolvedSource = data.roleSource || 'default_user';
            resolvedStatus = data.accountStatus === 'disabled' ? 'disabled' : 'active';
            backendResolved = true;
          }
        } catch {
          // Backend unreachable (e.g. offline APK): fall back cleanly to verified token claims & Firestore
        }

        if (!backendResolved) {
          try {
            const tokenRes = await targetUser.getIdTokenResult();
            const claims = tokenRes.claims || {};
            if (
              claims.role === 'MANAGER' ||
              claims.novaRole === 'MANAGER' ||
              claims.manager === true
            ) {
              resolvedRole = 'MANAGER';
              resolvedSource = 'custom_claim';
            } else if (
              targetUser.emailVerified &&
              (targetUser.email || '').trim().toLowerCase() === PRIMARY_OWNER_EMAIL
            ) {
              resolvedRole = 'MANAGER';
              resolvedSource = 'owner_bootstrap';
            } else if (targetUser.emailVerified) {
              const adminSnap = await getDoc(doc(db, 'admins', targetUser.uid)).catch(() => null);
              if (adminSnap) trackFirestoreQuotaOp('admins', 'read', 1);
              if (adminSnap?.exists() && adminSnap.data()?.role === 'MANAGER') {
                resolvedRole = 'MANAGER';
                resolvedSource = 'firestore_admin';
              }
            }
          } catch {
            // Keep default USER role when claims/Firestore fallback cannot resolve
          }
        }

        if (targetUser.emailVerified && resolvedStatus !== 'disabled') {
          const uid = targetUser.uid;
          const cleanEmail = clampStr(
            targetUser.email || `${uid}@nova.local`,
            320,
            `${uid}@nova.local`
          );
          const isPrimaryOwner =
            cleanEmail.trim().toLowerCase() === PRIMARY_OWNER_EMAIL;
          const nowIso = new Date().toISOString();

          // Synchronize Firestore userAccounts/{uid} record safely under Eight Pillars rules
          try {
            const accRef = doc(db, 'userAccounts', uid);
            const accSnap = await getDoc(accRef);
            trackFirestoreQuotaOp('userAccounts', 'read', 1);
            if (!accSnap.exists()) {
              await setDoc(accRef, {
                uid,
                email: cleanEmail,
                displayName: clampStr(targetUser.displayName || '', 120),
                role: isPrimaryOwner ? 'MANAGER' : 'USER',
                status: 'active',
                emailVerified: true,
                lastLoginAt: nowIso,
                createdByUid: uid,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
              trackFirestoreQuotaOp('userAccounts', 'write', 1);
            } else {
              const accData = accSnap.data();
              if (accData.status === 'disabled' && !isPrimaryOwner) {
                resolvedStatus = 'disabled';
              } else {
                if (
                  !backendResolved &&
                  accData.role === 'MANAGER' &&
                  resolvedRole !== 'MANAGER'
                ) {
                  resolvedRole = 'MANAGER';
                  resolvedSource = 'directory';
                }
                await updateDoc(accRef, {
                  email: cleanEmail,
                  displayName: clampStr(
                    targetUser.displayName || String(accData.displayName || ''),
                    120
                  ),
                  emailVerified: true,
                  lastLoginAt: nowIso,
                  updatedAt: serverTimestamp(),
                });
                trackFirestoreQuotaOp('userAccounts', 'write', 1);
              }
            }
          } catch {
            // Keep auth resilient even if Firestore rules block disabled user writes
          }

          // Mark URL invite accepted when opened via ?inviteId=
          try {
            const params = new URLSearchParams(window.location.search);
            const inviteId = (params.get('inviteId') || '').trim();
            if (inviteId && /^[a-zA-Z0-9_-]{1,128}$/.test(inviteId)) {
              const invRef = doc(db, 'accountInvites', inviteId);
              const invSnap = await getDoc(invRef);
              trackFirestoreQuotaOp('accountInvites', 'read', 1);
              if (invSnap.exists()) {
                const invData = invSnap.data();
                if (
                  invData.status === 'pending' &&
                  String(invData.email || '').trim().toLowerCase() ===
                    cleanEmail.trim().toLowerCase()
                ) {
                  await updateDoc(invRef, {
                    status: 'accepted',
                    acceptedByUid: uid,
                    updatedAt: serverTimestamp(),
                  });
                  trackFirestoreQuotaOp('accountInvites', 'write', 1);
                }
              }
            }
          } catch {
            // Non-fatal
          }

          if (resolvedStatus !== 'disabled') {
            try {
              const syncResp = await fetch(apiUrl('/api/auth/session-sync'), {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  Authorization: `Bearer ${token}`,
                },
                body: JSON.stringify({
                  displayName: targetUser.displayName || '',
                }),
              });
              if (syncResp.status === 403) {
                const syncErr = (await syncResp.json().catch(() => ({}))) as { code?: string };
                if (syncErr.code === 'ACCOUNT_DISABLED') {
                  resolvedStatus = 'disabled';
                }
              } else if (syncResp.ok) {
                const syncData = (await syncResp.json()) as {
                  account?: { role?: NovaUserRole; status?: NovaAccountStatus };
                };
                if (syncData.account?.role === 'MANAGER') {
                  resolvedRole = 'MANAGER';
                }
              }
            } catch {
              // ignore network hiccup
            }
          }
        }

        if (resolvedStatus !== 'disabled') {
          await refreshGlobalConfig(targetUser, resolvedRole);
        }
      } catch {
        resolvedRole = 'USER';
        resolvedSource = 'default_user';
      } finally {
        setUserRole(resolvedRole);
        setRoleSource(resolvedSource);
        setAccountStatus(resolvedStatus);
        setRoleLoading(false);
      }

      return { role: resolvedRole, status: resolvedStatus };
    },
    [refreshGlobalConfig]
  );

  const executePushToCloud = useCallback(async (targetUser: User, sourceBrain: NovaBrain) => {
    if (!canUserCloudSync(targetUser)) {
      return;
    }
    const uid = targetUser.uid;
    if (activeHashUidRef.current !== uid) {
      activeHashUidRef.current = uid;
      lastSyncedDocHashesRef.current.clear();
    }
    const docHashes = lastSyncedDocHashesRef.current;

    setSyncStatus('syncing');
    setCloudError(null);

    try {
      const profileRef = doc(db, 'users', uid, 'private', 'profile');
      const prefsRef = doc(db, 'users', uid, 'settings', 'preferences');
      const usageRef = doc(db, 'users', uid, 'usage', 'stats');

      const [
        profileSnap,
        prefsStatus,
        usageStatus,
        existingMemState,
        existingProjState,
        existingTaskState,
        existingChatState,
        existingMsgState,
      ] = await Promise.all([
        getDoc(profileRef)
          .then((s) => {
            trackFirestoreQuotaOp('users', 'read', 1);
            return s;
          })
          .catch((err) => handleFirestoreError(err, OperationType.GET, `users/${uid}/private/profile`)),
        getDoc(prefsRef)
          .then((s) => {
            trackFirestoreQuotaOp('users', 'read', 1);
            return { ok: true, exists: s.exists() };
          })
          .catch(() => ({ ok: false, exists: false })),
        getDoc(usageRef)
          .then((s) => {
            trackFirestoreQuotaOp('users', 'read', 1);
            return { ok: true, exists: s.exists() };
          })
          .catch(() => ({ ok: false, exists: false })),
        (async () => {
          try {
            const s = await getDocs(
              query(
                collection(db, 'users', uid, 'memories'),
                where('ownerId', '==', uid),
                limit(500)
              )
            );
            trackFirestoreQuotaOp('users', 'read', Math.max(1, s.size));
            return { ids: new Set(s.docs.map((d) => d.id)), truncated: s.size >= 500 };
          } catch (err) {
            handleFirestoreError(err, OperationType.LIST, `users/${uid}/memories`);
          }
        })(),
        (async () => {
          try {
            const s = await getDocs(
              query(
                collection(db, 'users', uid, 'projects'),
                where('ownerId', '==', uid),
                limit(500)
              )
            );
            trackFirestoreQuotaOp('users', 'read', Math.max(1, s.size));
            return { ids: new Set(s.docs.map((d) => d.id)), truncated: s.size >= 500 };
          } catch (err) {
            handleFirestoreError(err, OperationType.LIST, `users/${uid}/projects`);
          }
        })(),
        (async () => {
          try {
            const s = await getDocs(
              query(
                collection(db, 'users', uid, 'tasks'),
                where('ownerId', '==', uid),
                limit(500)
              )
            );
            trackFirestoreQuotaOp('users', 'read', Math.max(1, s.size));
            return { ids: new Set(s.docs.map((d) => d.id)), truncated: s.size >= 500 };
          } catch (err) {
            handleFirestoreError(err, OperationType.LIST, `users/${uid}/tasks`);
          }
        })(),
        (async () => {
          try {
            const s = await getDocs(
              query(
                collection(db, 'users', uid, 'chatSessions'),
                where('ownerId', '==', uid),
                limit(500)
              )
            );
            trackFirestoreQuotaOp('users', 'read', Math.max(1, s.size));
            return { ids: new Set(s.docs.map((d) => d.id)), truncated: s.size >= 500 };
          } catch (err) {
            handleFirestoreError(err, OperationType.LIST, `users/${uid}/chatSessions`);
          }
        })(),
        (async () => {
          try {
            const s = await getDocs(
              query(
                collection(db, 'users', uid, 'conversations'),
                where('ownerId', '==', uid),
                limit(500)
              )
            );
            trackFirestoreQuotaOp('users', 'read', Math.max(1, s.size));
            return { ids: new Set(s.docs.map((d) => d.id)), truncated: s.size >= 500 };
          } catch (err) {
            handleFirestoreError(err, OperationType.LIST, `users/${uid}/conversations`);
          }
        })(),
      ]);

      const existingMemIds = existingMemState.ids;
      const existingProjIds = existingProjState.ids;
      const existingTaskIds = existingTaskState.ids;
      const existingChatIds = existingChatState.ids;
      const existingMsgIds = existingMsgState.ids;

      const profileExists = profileSnap.exists();
      const prefsExists = prefsStatus.exists;
      const usageExists = usageStatus.exists;

      const batches: WriteBatch[] = [writeBatch(db)];
      let opCount = 0;
      let totalWritesCount = 0;
      let totalDeletesCount = 0;

      const enqueue = (fn: (b: WriteBatch) => void, opKind: 'write' | 'delete' = 'write') => {
        if (opCount >= 380) {
          batches.push(writeBatch(db));
          opCount = 0;
        }
        fn(batches[batches.length - 1]);
        opCount += 1;
        if (opKind === 'delete') totalDeletesCount += 1;
        else totalWritesCount += 1;
      };

      const stagedHashUpdates: Array<[string, string | null]> = [];

      // 1. Profile
      const profilePayload = buildProfilePayload(targetUser, sourceBrain, !profileExists);
      const { createdAt: _pc, updatedAt: _pu, ...profileComparable } = profilePayload;
      const profileHash = JSON.stringify(profileComparable);
      if (!profileExists || docHashes.get('profile') !== profileHash) {
        enqueue((b) => {
          if (profileExists) {
            const { ownerId: _o, createdAt: _c, ...updateFields } = profilePayload;
            b.update(profileRef, updateFields);
          } else {
            b.set(profileRef, profilePayload);
          }
        });
        stagedHashUpdates.push(['profile', profileHash]);
      }

      // 2. Memories
      const activeMemIds = new Set<string>();
      sourceBrain.memories.slice(0, 200).forEach((mem, idx) => {
        const cleanText = clampStr(mem.text.trim(), 2000);
        if (!cleanText) return;
        const id = sanitizeDocId(mem.id, 'mem', idx);
        if (activeMemIds.has(id)) return;
        activeMemIds.add(id);
        const fields = {
          text: cleanText,
          category: clampStr(mem.category || 'Personale', 60),
          date: clampStr(mem.date || new Date().toISOString(), 64),
        };
        const hash = JSON.stringify(fields);
        const hashKey = `mem:${id}`;
        const exists = existingMemIds.has(id);
        if (exists && docHashes.get(hashKey) === hash) return;
        if (!exists && existingMemState.truncated) return;
        const ref = doc(db, 'users', uid, 'memories', id);
        if (exists) {
          enqueue((b) => b.update(ref, { ...fields, updatedAt: serverTimestamp() }));
        } else {
          enqueue((b) =>
            b.set(ref, {
              ownerId: uid,
              ...fields,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            })
          );
        }
        stagedHashUpdates.push([hashKey, hash]);
      });
      existingMemIds.forEach((id) => {
        if (!activeMemIds.has(id)) {
          enqueue((b) => b.delete(doc(db, 'users', uid, 'memories', id)), 'delete');
          stagedHashUpdates.push([`mem:${id}`, null]);
        }
      });

      // 3. Projects
      const activeProjIds = new Set<string>();
      sourceBrain.projects.slice(0, 100).forEach((proj, idx) => {
        const cleanName = clampStr(proj.name.trim(), 160);
        if (!cleanName) return;
        const id = sanitizeDocId(proj.id, 'proj', idx);
        if (activeProjIds.has(id)) return;
        activeProjIds.add(id);
        const status = VALID_STATUSES.includes(proj.status || 'attivo')
          ? (proj.status || 'attivo')
          : 'attivo';
        const fields = {
          name: cleanName,
          description: clampStr(proj.description || '', 3000),
          status,
          date: clampStr(proj.date || new Date().toISOString(), 64),
        };
        const hash = JSON.stringify(fields);
        const hashKey = `proj:${id}`;
        const exists = existingProjIds.has(id);
        if (exists && docHashes.get(hashKey) === hash) return;
        if (!exists && existingProjState.truncated) return;
        const ref = doc(db, 'users', uid, 'projects', id);
        if (exists) {
          enqueue((b) => b.update(ref, { ...fields, updatedAt: serverTimestamp() }));
        } else {
          enqueue((b) =>
            b.set(ref, {
              ownerId: uid,
              ...fields,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            })
          );
        }
        stagedHashUpdates.push([hashKey, hash]);
      });
      existingProjIds.forEach((id) => {
        if (!activeProjIds.has(id)) {
          enqueue((b) => b.delete(doc(db, 'users', uid, 'projects', id)), 'delete');
          stagedHashUpdates.push([`proj:${id}`, null]);
        }
      });

      // 4. Tasks
      const activeTaskIds = new Set<string>();
      sourceBrain.tasks.slice(0, 150).forEach((task, idx) => {
        const cleanText = clampStr(task.text.trim(), 500);
        if (!cleanText) return;
        const id = sanitizeDocId(task.id, 'task', idx);
        if (activeTaskIds.has(id)) return;
        activeTaskIds.add(id);
        const fields = {
          text: cleanText,
          done: Boolean(task.done),
        };
        const hash = JSON.stringify(fields);
        const hashKey = `task:${id}`;
        const exists = existingTaskIds.has(id);
        if (exists && docHashes.get(hashKey) === hash) return;
        if (!exists && existingTaskState.truncated) return;
        const ref = doc(db, 'users', uid, 'tasks', id);
        if (exists) {
          enqueue((b) => b.update(ref, { ...fields, updatedAt: serverTimestamp() }));
        } else {
          enqueue((b) =>
            b.set(ref, {
              ownerId: uid,
              ...fields,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            })
          );
        }
        stagedHashUpdates.push([hashKey, hash]);
      });
      existingTaskIds.forEach((id) => {
        if (!activeTaskIds.has(id)) {
          enqueue((b) => b.delete(doc(db, 'users', uid, 'tasks', id)), 'delete');
          stagedHashUpdates.push([`task:${id}`, null]);
        }
      });

      // 5. Chat Sessions
      const normalizedBrain = normalizeBrainChatSessions(sourceBrain);
      const activeChatIds = new Set<string>();
      const sessionFallbackId = sanitizeDocId(normalizedBrain.chatSessions?.[0]?.id, 'chat', 0);
      (normalizedBrain.chatSessions || []).slice(0, 60).forEach((sess, idx) => {
        const id = sanitizeDocId(sess.id, 'chat', idx);
        if (activeChatIds.has(id)) return;
        activeChatIds.add(id);
        const title = clampStr(sess.title?.trim() || 'Nuova chat', 120, 'Nuova chat') || 'Nuova chat';
        const startedAt = clampStr(sess.startedAt || new Date().toISOString(), 64);
        const lastActivityAt = clampStr(sess.lastActivityAt || startedAt, 64);
        const pinned = Boolean(sess.pinned);
        const hash = JSON.stringify({ title, startedAt, lastActivityAt, pinned });
        const hashKey = `chat:${id}`;
        const exists = existingChatIds.has(id);
        if (exists && docHashes.get(hashKey) === hash) return;
        if (!exists && existingChatState.truncated) return;
        const ref = doc(db, 'users', uid, 'chatSessions', id);
        if (exists) {
          enqueue((b) =>
            b.update(ref, {
              title,
              lastActivityAt,
              pinned,
              updatedAt: serverTimestamp(),
            })
          );
        } else {
          enqueue((b) =>
            b.set(ref, {
              ownerId: uid,
              title,
              startedAt,
              lastActivityAt,
              pinned,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            })
          );
        }
        stagedHashUpdates.push([hashKey, hash]);
      });
      existingChatIds.forEach((id) => {
        if (!activeChatIds.has(id)) {
          enqueue((b) => b.delete(doc(db, 'users', uid, 'chatSessions', id)), 'delete');
          stagedHashUpdates.push([`chat:${id}`, null]);
        }
      });

      // 6. Conversations (text messages synchronized safely under owner UID; binary attachments stay on-device)
      const activeMsgIds = new Set<string>();
      normalizedBrain.conversations.slice(-140).forEach((msg, idx) => {
        const id = sanitizeDocId(msg.id, 'msg', idx);
        if (activeMsgIds.has(id)) return;
        activeMsgIds.add(id);
        const chatId = isValidFirestoreId(msg.chatId) ? msg.chatId : sessionFallbackId;
        const text = clampStr(msg.text || '', 20000);
        const date = clampStr(msg.date || new Date().toISOString(), 64);
        const role: 'user' | 'assistant' = msg.role === 'assistant' ? 'assistant' : 'user';
        const modelUsed =
          typeof msg.modelUsed === 'string' && msg.modelUsed.trim()
            ? clampStr(msg.modelUsed.trim(), 80)
            : undefined;
        const isError = typeof msg.isError === 'boolean' ? msg.isError : undefined;

        const hash = JSON.stringify({ chatId, role, text, date, modelUsed, isError });
        const hashKey = `msg:${id}`;
        const exists = existingMsgIds.has(id);
        if (exists && docHashes.get(hashKey) === hash) return;
        if (!exists && existingMsgState.truncated) return;

        const ref = doc(db, 'users', uid, 'conversations', id);
        if (exists) {
          const updatePayload: Record<string, unknown> = {
            chatId,
            text,
            updatedAt: serverTimestamp(),
          };
          if (modelUsed !== undefined) updatePayload.modelUsed = modelUsed;
          if (isError !== undefined) updatePayload.isError = isError;
          enqueue((b) => b.update(ref, updatePayload));
        } else {
          const createPayload: Record<string, unknown> = {
            ownerId: uid,
            chatId,
            role,
            text,
            date,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          };
          if (modelUsed !== undefined) createPayload.modelUsed = modelUsed;
          if (isError !== undefined) createPayload.isError = isError;
          enqueue((b) => b.set(ref, createPayload));
        }
        stagedHashUpdates.push([hashKey, hash]);
      });
      existingMsgIds.forEach((id) => {
        if (!activeMsgIds.has(id)) {
          enqueue((b) => b.delete(doc(db, 'users', uid, 'conversations', id)), 'delete');
          stagedHashUpdates.push([`msg:${id}`, null]);
        }
      });

      // 7. Personal Preferences (only write when existence check succeeded to prevent create/update rule mismatch)
      if (prefsStatus.ok) {
        const normPrefs = normalizePreferencesForCloud(preferencesRef.current);
        const prefsHash = JSON.stringify(normPrefs);
        if (!prefsExists || docHashes.get('prefs') !== prefsHash) {
          enqueue((b) => {
            if (prefsExists) {
              b.update(prefsRef, {
                ...normPrefs,
                updatedAt: serverTimestamp(),
              });
            } else {
              b.set(prefsRef, {
                ownerId: uid,
                ...normPrefs,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
            }
          });
          stagedHashUpdates.push(['prefs', prefsHash]);
        }
      }

      // 8. Personal Usage Summary (only write when existence check succeeded)
      if (usageStatus.ok) {
        const usageSummaryBase = {
          sessionsCount: Math.min(10000, Math.max(0, normalizedBrain.chatSessions?.length || 0)),
          messagesCount: Math.min(100000, Math.max(0, normalizedBrain.conversations.length)),
          projectsCount: Math.min(10000, Math.max(0, normalizedBrain.projects.length)),
          memoriesCount: Math.min(10000, Math.max(0, normalizedBrain.memories.length)),
          tasksCount: Math.min(10000, Math.max(0, normalizedBrain.tasks.length)),
          lastPlatform: getCurrentUsagePlatform(),
          isAnonymousSession: Boolean(targetUser.isAnonymous),
        };
        const usageHash = JSON.stringify(usageSummaryBase);
        if (!usageExists || docHashes.get('usage') !== usageHash) {
          const lastActiveAt = new Date().toISOString().slice(0, 64);
          enqueue((b) => {
            if (usageExists) {
              b.update(usageRef, {
                ...usageSummaryBase,
                lastActiveAt,
                updatedAt: serverTimestamp(),
              });
            } else {
              b.set(usageRef, {
                ownerId: uid,
                ...usageSummaryBase,
                lastActiveAt,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
            }
          });
          stagedHashUpdates.push(['usage', usageHash]);
        }
      }

      if (totalWritesCount > 0 || totalDeletesCount > 0) {
        for (const batch of batches) {
          try {
            await batch.commit();
          } catch (err) {
            handleFirestoreError(err, OperationType.WRITE, `users/${uid}`);
          }
        }
        stagedHashUpdates.forEach(([k, val]) => {
          if (val === null) docHashes.delete(k);
          else docHashes.set(k, val);
        });
        if (totalWritesCount > 0) {
          trackFirestoreQuotaOp('users', 'write', totalWritesCount);
        }
        if (totalDeletesCount > 0) {
          trackFirestoreQuotaOp('users', 'delete', totalDeletesCount);
        }
      }

      lastPushedSignatureRef.current = computeCoreCloudSignature(
        sourceBrain,
        preferencesRef.current,
        targetUser.isAnonymous
      );
      setLastSyncedAt(new Date().toISOString());
      setSyncStatus('synced');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Errore durante la sincronizzazione cloud.';
      setCloudError(
        msg.includes('permission') || msg.includes('Missing or insufficient')
          ? 'Permessi Firestore insufficienti per il salvataggio utente.'
          : msg
      );
      setSyncStatus('error');
    }
  }, []);

  const pushToCloud = useCallback(
    (targetUser: User, sourceBrain?: NovaBrain) =>
      enqueueSyncOp(() => executePushToCloud(targetUser, sourceBrain ?? brainRef.current)),
    [enqueueSyncOp, executePushToCloud]
  );

  const pullAndMergeFromCloud = useCallback(
    (targetUser: User, replaceLocalWithCloud = false) =>
      enqueueSyncOp(async () => {
        if (!canUserCloudSync(targetUser)) {
          return;
        }
        const uid = targetUser.uid;
      if (activeHashUidRef.current !== uid) {
        activeHashUidRef.current = uid;
        lastSyncedDocHashesRef.current.clear();
      }
      const docHashes = lastSyncedDocHashesRef.current;

      isPullingRef.current = true;
      setSyncStatus('syncing');
      setCloudError(null);

      try {
        const profileRef = doc(db, 'users', uid, 'private', 'profile');
        const prefsRef = doc(db, 'users', uid, 'settings', 'preferences');

        const [profileSnap, prefsSnap, memSnap, projSnap, taskSnap, chatSnap, msgSnap] =
          await Promise.all([
            getDoc(profileRef)
              .then((s) => {
                trackFirestoreQuotaOp('users', 'read', 1);
                return s;
              })
              .catch((err) => handleFirestoreError(err, OperationType.GET, `users/${uid}/private/profile`)),
            getDoc(prefsRef)
              .then((s) => {
                trackFirestoreQuotaOp('users', 'read', 1);
                return s;
              })
              .catch(() => null),
            (async () => {
              try {
                const s = await getDocs(
                  query(
                    collection(db, 'users', uid, 'memories'),
                    where('ownerId', '==', uid),
                    limit(200)
                  )
                );
                trackFirestoreQuotaOp('users', 'read', Math.max(1, s.size));
                return s;
              } catch (err) {
                handleFirestoreError(err, OperationType.LIST, `users/${uid}/memories`);
              }
            })(),
            (async () => {
              try {
                const s = await getDocs(
                  query(
                    collection(db, 'users', uid, 'projects'),
                    where('ownerId', '==', uid),
                    limit(100)
                  )
                );
                trackFirestoreQuotaOp('users', 'read', Math.max(1, s.size));
                return s;
              } catch (err) {
                handleFirestoreError(err, OperationType.LIST, `users/${uid}/projects`);
              }
            })(),
            (async () => {
              try {
                const s = await getDocs(
                  query(
                    collection(db, 'users', uid, 'tasks'),
                    where('ownerId', '==', uid),
                    limit(150)
                  )
                );
                trackFirestoreQuotaOp('users', 'read', Math.max(1, s.size));
                return s;
              } catch (err) {
                handleFirestoreError(err, OperationType.LIST, `users/${uid}/tasks`);
              }
            })(),
            (async () => {
              try {
                const s = await getDocs(
                  query(
                    collection(db, 'users', uid, 'chatSessions'),
                    where('ownerId', '==', uid),
                    limit(80)
                  )
                );
                trackFirestoreQuotaOp('users', 'read', Math.max(1, s.size));
                return s;
              } catch (err) {
                handleFirestoreError(err, OperationType.LIST, `users/${uid}/chatSessions`);
              }
            })(),
            (async () => {
              try {
                const s = await getDocs(
                  query(
                    collection(db, 'users', uid, 'conversations'),
                    where('ownerId', '==', uid),
                    limit(160)
                  )
                );
                trackFirestoreQuotaOp('users', 'read', Math.max(1, s.size));
                return s;
              } catch (err) {
                handleFirestoreError(err, OperationType.LIST, `users/${uid}/conversations`);
              }
            })(),
          ]);

        const profileData = profileSnap.exists()
          ? (profileSnap.data() as Record<string, unknown>)
          : null;

        if (prefsSnap?.exists() && onApplyCloudPreferences) {
          const pd = prefsSnap.data() as Record<string, unknown>;
          const cloudPrefs: NovaLocalPreferences = {
            preferredModel: VALID_MODELS.includes(pd.preferredModel as ChatModelChoice)
              ? (pd.preferredModel as ChatModelChoice)
              : 'auto',
            autoSpeak: Boolean(pd.autoSpeak),
            autoSwitchOn503: pd.autoSwitchOn503 !== false,
            dictationLanguage: String(pd.dictationLanguage || 'it-IT'),
            updatedAt: new Date().toISOString(),
          };
          docHashes.set('prefs', JSON.stringify(normalizePreferencesForCloud(cloudPrefs)));
          onApplyCloudPreferences(cloudPrefs);
        }

        const current = brainRef.current;
        const localMemMap = new Map(current.memories.map((m) => [m.id, m]));

        const cloudMemories: NovaMemory[] = memSnap.docs.map((d) => {
          const data = d.data();
          const localMatch = localMemMap.get(d.id);
          const item: NovaMemory = {
            id: d.id,
            text: String(data.text || ''),
            category: String(data.category || 'Personale'),
            date: String(data.date || new Date().toISOString()),
            ...(localMatch?.embedding ? { embedding: localMatch.embedding } : {}),
          };
          docHashes.set(
            `mem:${d.id}`,
            JSON.stringify({ text: item.text, category: item.category, date: item.date })
          );
          return item;
        });

        const cloudProjects: NovaProject[] = projSnap.docs.map((d) => {
          const data = d.data();
          const item: NovaProject = {
            id: d.id,
            name: String(data.name || ''),
            description: String(data.description || ''),
            status: VALID_STATUSES.includes(data.status) ? data.status : 'attivo',
            date: String(data.date || new Date().toISOString()),
          };
          docHashes.set(
            `proj:${d.id}`,
            JSON.stringify({
              name: item.name,
              description: item.description,
              status: item.status,
              date: item.date,
            })
          );
          return item;
        });

        const cloudTasks: NovaTask[] = taskSnap.docs.map((d) => {
          const data = d.data();
          const item: NovaTask = {
            id: d.id,
            text: String(data.text || ''),
            done: Boolean(data.done),
          };
          docHashes.set(`task:${d.id}`, JSON.stringify({ text: item.text, done: item.done }));
          return item;
        });

        const cloudChatSessions: NovaChatSession[] = chatSnap.docs.map((d) => {
          const data = d.data();
          const item: NovaChatSession = {
            id: d.id,
            title: String(data.title || 'Nuova chat'),
            startedAt: String(data.startedAt || new Date().toISOString()),
            lastActivityAt: String(data.lastActivityAt || data.startedAt || new Date().toISOString()),
            pinned: Boolean(data.pinned),
          };
          docHashes.set(
            `chat:${d.id}`,
            JSON.stringify({
              title: item.title,
              startedAt: item.startedAt,
              lastActivityAt: item.lastActivityAt,
              pinned: Boolean(item.pinned),
            })
          );
          return item;
        });

        const localMsgMap = new Map(
          current.conversations.filter((m) => m.id).map((m) => [m.id as string, m])
        );

        const cloudMessages: NovaMessage[] = msgSnap.docs
          .map((d) => {
            const data = d.data();
            const localMatch = localMsgMap.get(d.id);
            const chatId =
              typeof data.chatId === 'string' && data.chatId.length > 0 ? data.chatId : undefined;
            const role: 'user' | 'assistant' = data.role === 'assistant' ? 'assistant' : 'user';
            const text = String(data.text || '');
            const date = String(data.date || new Date().toISOString());
            const modelUsed = typeof data.modelUsed === 'string' ? data.modelUsed : undefined;
            const isError = typeof data.isError === 'boolean' ? data.isError : undefined;
            docHashes.set(
              `msg:${d.id}`,
              JSON.stringify({ chatId: chatId || '', role, text, date, modelUsed, isError })
            );
            return {
              id: d.id,
              chatId,
              role,
              text,
              date,
              ...(modelUsed !== undefined ? { modelUsed } : {}),
              ...(isError !== undefined ? { isError } : {}),
              ...(localMatch?.attachments ? { attachments: localMatch.attachments } : {}),
              ...(localMatch?.recalledMemories ? { recalledMemories: localMatch.recalledMemories } : {}),
            };
          })
          .sort((a, b) => (Date.parse(a.date) || 0) - (Date.parse(b.date) || 0));

        const cloudHasData =
          Boolean(profileData) ||
          cloudMemories.length > 0 ||
          cloudProjects.length > 0 ||
          cloudTasks.length > 0 ||
          cloudChatSessions.length > 0 ||
          cloudMessages.length > 0;

        if (!cloudHasData) {
          await executePushToCloud(targetUser, brainRef.current);
          return;
        }

        const mergeById = <T extends { id?: string }>(
          cloudList: T[],
          localList: T[],
          prefix: string
        ): T[] => {
          if (replaceLocalWithCloud) return cloudList;
          const seen = new Set(cloudList.map((item, i) => item.id || `${prefix}_${i}`));
          const extraLocal = localList.filter(
            (item, i) => !seen.has(item.id || `${prefix}_${i}`)
          );
          return [...cloudList, ...extraLocal];
        };

        const mergedMemories = mergeById(cloudMemories, current.memories, 'mem').sort(
          (a, b) => (Date.parse(b.date) || 0) - (Date.parse(a.date) || 0)
        );
        const mergedProjects = mergeById(cloudProjects, current.projects, 'proj');
        const mergedTasks = mergeById(cloudTasks, current.tasks, 'task');
        const mergedSessions = mergeById(
          cloudChatSessions,
          current.chatSessions || [],
          'chat'
        ).sort((a, b) => (Date.parse(b.lastActivityAt) || 0) - (Date.parse(a.lastActivityAt) || 0));
        const mergedMessages = mergeById(cloudMessages, current.conversations, 'msg').sort(
          (a, b) => (Date.parse(a.date) || 0) - (Date.parse(b.date) || 0)
        );

        const nextBrain = normalizeBrainChatSessions({
          ...current,
          identity: profileData
            ? {
                name: String(profileData.identityName || current.identity.name || 'NOVA'),
                personality: String(profileData.personality ?? current.identity.personality),
                voiceName: VALID_VOICES.includes(profileData.voiceName as VoiceName)
                  ? (profileData.voiceName as VoiceName)
                  : current.identity.voiceName,
              }
            : current.identity,
          code:
            profileData && typeof profileData.code === 'string' && profileData.code.length > 0
              ? profileData.code
              : current.code,
          filename:
            profileData && typeof profileData.filename === 'string'
              ? profileData.filename
              : current.filename,
          language:
            profileData && VALID_LANGUAGES.includes(profileData.language as CodeLanguage)
              ? (profileData.language as CodeLanguage)
              : current.language,
          photoRequest:
            profileData && typeof profileData.photoRequest === 'string'
              ? profileData.photoRequest
              : current.photoRequest,
          activeChatId:
            typeof profileData?.activeChatId === 'string' && profileData.activeChatId
              ? profileData.activeChatId
              : current.activeChatId,
          chatSessions: mergedSessions.length > 0 ? mergedSessions : current.chatSessions,
          conversations: mergedMessages,
          memories: mergedMemories,
          projects: mergedProjects,
          tasks: mergedTasks,
          updatedAt: new Date().toISOString(),
        });

        skipNextAutoPushRef.current = true;
        onApplyCloudBrain(nextBrain);

        if (!replaceLocalWithCloud) {
          await executePushToCloud(targetUser, nextBrain);
        } else {
          lastPushedSignatureRef.current = computeCoreCloudSignature(
            nextBrain,
            preferencesRef.current,
            targetUser.isAnonymous
          );
          setLastSyncedAt(new Date().toISOString());
          setSyncStatus('synced');
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Errore caricamento dal cloud.';
        setCloudError(msg);
        setSyncStatus('error');
      } finally {
        isPullingRef.current = false;
      }
      }),
    [enqueueSyncOp, executePushToCloud, onApplyCloudBrain, onApplyCloudPreferences]
  );

  const applyAuthPersistence = useCallback(async (persist: boolean) => {
    try {
      if (!persist) {
        await setPersistence(auth, browserSessionPersistence);
        return;
      }
      try {
        await setPersistence(auth, indexedDBLocalPersistence);
      } catch {
        await setPersistence(auth, browserLocalPersistence);
      }
    } catch {
      // Ignore persistence error if unsupported in strict private browsing
    }
  }, []);

  const applyAuthPersistenceRef = useRef(applyAuthPersistence);
  applyAuthPersistenceRef.current = applyAuthPersistence;
  const pullAndMergeRef = useRef(pullAndMergeFromCloud);
  pullAndMergeRef.current = pullAndMergeFromCloud;
  const refreshVerifiedRoleRef = useRef(refreshVerifiedRole);
  refreshVerifiedRoleRef.current = refreshVerifiedRole;

  useEffect(() => {
    if (!auth.currentUser?.isAnonymous) {
      void applyAuthPersistenceRef.current(readKeepConnectedPreference());
    } else {
      void applyAuthPersistenceRef.current(true);
    }
    if (isNativePlatform()) {
      void getRedirectResult(auth).catch((err) => {
        const mapped = formatFirebaseAuthError(err, 'google', true);
        setCloudError(mapped.message);
      });
    }
    const unsub = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setEmailVerified(Boolean(firebaseUser?.emailVerified));
      setAuthReady(true);

      if (!firebaseUser) {
        activeHashUidRef.current = null;
        lastSyncedDocHashesRef.current.clear();
        lastPushedSignatureRef.current = '';
        setUserRole(null);
        setRoleSource(null);
        setAccountStatus('active');
        setRoleLoading(false);
        setSyncStatus('idle');
        setCloudError(null);
        return;
      }

      if (firebaseUser.isAnonymous) {
        setUserRole('USER');
        setRoleSource('anonymous_guest');
        setAccountStatus('active');
        setRoleLoading(false);
        void pullAndMergeRef.current(firebaseUser, false);
        return;
      }

      void refreshVerifiedRoleRef.current(firebaseUser).then((verified) => {
        if (firebaseUser.emailVerified && verified.status !== 'disabled') {
          void pullAndMergeRef.current(firebaseUser, false);
        }
      });
    });
    return () => unsub();
  }, []);

  // Auto-sync local edits to Firestore (both verified accounts AND anonymous guest UIDs)
  useEffect(() => {
    if (
      !authReady ||
      !canUserCloudSync(user) ||
      (!user.isAnonymous && accountStatus === 'disabled') ||
      isPullingRef.current
    ) {
      return;
    }
    if (skipNextAutoPushRef.current) {
      skipNextAutoPushRef.current = false;
      return;
    }
    const sig = computeCoreCloudSignature(brain, localPreferences, user.isAnonymous);
    if (sig === lastPushedSignatureRef.current) return;

    const timer = window.setTimeout(() => {
      const latestSig = computeCoreCloudSignature(
        brainRef.current,
        preferencesRef.current,
        user.isAnonymous
      );
      if (latestSig === lastPushedSignatureRef.current) return;
      void pushToCloud(user, brainRef.current);
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [authReady, user, emailVerified, accountStatus, brain, localPreferences, pushToCloud]);

  // Flush pending cloud sync automatically when connectivity returns
  useEffect(() => {
    const onOnline = () => {
      const current = auth.currentUser;
      if (!canUserCloudSync(current)) return;
      if (!current.isAnonymous && accountStatus === 'disabled') return;
      const sig = computeCoreCloudSignature(
        brainRef.current,
        preferencesRef.current,
        current.isAnonymous
      );
      if (sig !== lastPushedSignatureRef.current) {
        void pushToCloud(current, brainRef.current);
      }
    };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [accountStatus, pushToCloud]);

  const signInAsAnonymousGuest = async (): Promise<boolean> => {
    setCloudError(null);
    setAuthNotice(null);
    setAnonymousSigningIn(true);
    try {
      setKeepConnected(true);
      await applyAuthPersistence(true);

      // Reuse existing anonymous Firebase session if already present without creating duplicates
      if (auth.currentUser?.isAnonymous) {
        setUser(auth.currentUser);
        setUserRole('USER');
        setRoleSource('anonymous_guest');
        setAccountStatus('active');
        setAuthNotice('Sessione Utente Prova esistente recuperata automaticamente.');
        void pullAndMergeFromCloud(auth.currentUser, false);
        return true;
      }

      const cred = await signInAnonymously(auth);
      setUser(cred.user);
      setEmailVerified(false);
      setUserRole('USER');
      setRoleSource('anonymous_guest');
      setAccountStatus('active');
      return true;
    } catch (err) {
      const mapped = formatFirebaseAuthError(err, 'anonymous', isNativePlatform());
      console.error('Firebase Anonymous Auth Error:', mapped.code, getActiveAuthHostname(), err);
      setCloudError(mapped.message);
      return false;
    } finally {
      setAnonymousSigningIn(false);
    }
  };

  const signInWithGoogle = async (keepConnectedOverride?: boolean) => {
    setCloudError(null);
    setAuthNotice(null);
    const shouldPersist =
      typeof keepConnectedOverride === 'boolean' ? keepConnectedOverride : keepConnected;
    if (typeof keepConnectedOverride === 'boolean') {
      setKeepConnected(keepConnectedOverride);
    }
    await applyAuthPersistence(shouldPersist);

    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const mapped = formatFirebaseAuthError(err, 'google', isNativePlatform());
      if (
        isNativePlatform() &&
        (mapped.code === 'auth/popup-blocked' ||
          mapped.code === 'auth/operation-not-supported-in-this-environment')
      ) {
        try {
          await signInWithRedirect(auth, googleProvider);
          return;
        } catch (redirectErr) {
          const rMapped = formatFirebaseAuthError(redirectErr, 'google', true);
          setCloudError(rMapped.message);
          return;
        }
      }
      setCloudError(mapped.message);
    }
  };

  const signInWithEmail = async (
    email: string,
    password: string,
    keepConnectedOverride?: boolean
  ) => {
    setCloudError(null);
    setAuthNotice(null);
    const shouldPersist =
      typeof keepConnectedOverride === 'boolean' ? keepConnectedOverride : keepConnected;
    if (typeof keepConnectedOverride === 'boolean') {
      setKeepConnected(keepConnectedOverride);
    }
    await applyAuthPersistence(shouldPersist);

    try {
      await signInWithEmailAndPassword(auth, email.trim(), password);
    } catch (err) {
      const mapped = formatFirebaseAuthError(err, 'email_signin', isNativePlatform());
      setCloudError(mapped.message);
    }
  };

  const registerWithEmail = async (
    email: string,
    password: string,
    keepConnectedOverride?: boolean,
    displayName?: string
  ) => {
    setCloudError(null);
    setAuthNotice(null);
    const hasInviteLink =
      typeof window !== 'undefined' &&
      new URLSearchParams(window.location.search).has('inviteId');
    if (!signupPolicy.allowPublicSignup && !hasInviteLink) {
      setCloudError(
        'La registrazione pubblica è momentaneamente sospesa dal Manager. Richiedi un invito oppure accedi con un account esistente.'
      );
      return;
    }

    const shouldPersist =
      typeof keepConnectedOverride === 'boolean' ? keepConnectedOverride : keepConnected;
    if (typeof keepConnectedOverride === 'boolean') {
      setKeepConnected(keepConnectedOverride);
    }
    await applyAuthPersistence(shouldPersist);

    try {
      const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
      const cleanName = (displayName || '').trim().slice(0, 120);
      if (cleanName) {
        await updateProfile(cred.user, { displayName: cleanName }).catch(() => {});
      }
      try {
        await sendEmailVerification(cred.user);
        setAuthNotice(
          `Account Utente creato! Abbiamo inviato un link di verifica a ${cred.user.email}: aprilo prima di entrare in NOVA.`
        );
      } catch {
        setAuthNotice(
          'Account Utente creato. Premi "Invia email di verifica" se non ricevi il link entro un minuto.'
        );
      }
    } catch (err) {
      const mapped = formatFirebaseAuthError(err, 'email_register', isNativePlatform());
      setCloudError(mapped.message);
    }
  };

  const linkAnonymousWithGoogle = async (): Promise<{
    ok: boolean;
    error?: string;
    notice?: string;
  }> => {
    const current = auth.currentUser;
    if (!current || !current.isAnonymous) {
      return { ok: false, error: 'Nessuna sessione anonima attiva da collegare.' };
    }
    setCloudError(null);
    setAuthNotice(null);
    setLinkingAccount(true);
    try {
      await applyAuthPersistence(true);
      // Save current snapshot before upgrade so zero changes are missed
      await pushToCloud(current, brainRef.current);

      const res = await linkWithPopup(current, googleProvider);
      await res.user.reload();
      await res.user.getIdToken(true);
      setUser(res.user);
      setEmailVerified(Boolean(res.user.emailVerified));
      await refreshVerifiedRole(res.user);
      await pushToCloud(res.user, brainRef.current);

      const notice = `Account Google (${res.user.email || 'verificato'}) collegato con successo mantenendo il tuo UID (${res.user.uid}) e tutti i dati esistenti.`;
      setAuthNotice(notice);
      return { ok: true, notice };
    } catch (err) {
      const mapped = formatFirebaseAuthError(err, 'link_google', isNativePlatform());
      if (
        isNativePlatform() &&
        (mapped.code === 'auth/popup-blocked' ||
          mapped.code === 'auth/operation-not-supported-in-this-environment')
      ) {
        try {
          await linkWithRedirect(current, googleProvider);
          return { ok: true };
        } catch (redirectErr) {
          const rMapped = formatFirebaseAuthError(redirectErr, 'link_google', true);
          setCloudError(rMapped.message);
          return { ok: false, error: rMapped.message };
        }
      }
      setCloudError(mapped.message);
      return { ok: false, error: mapped.message };
    } finally {
      setLinkingAccount(false);
    }
  };

  const linkAnonymousWithEmail = async (
    email: string,
    password: string,
    displayName?: string
  ): Promise<{ ok: boolean; error?: string; notice?: string }> => {
    const current = auth.currentUser;
    if (!current || !current.isAnonymous) {
      return { ok: false, error: 'Nessuna sessione anonima attiva da collegare.' };
    }
    const cleanedEmail = email.trim();
    if (!cleanedEmail || !password) {
      return { ok: false, error: 'Inserisci email e password valide.' };
    }
    if (password.length < 6) {
      return { ok: false, error: 'La password deve avere almeno 6 caratteri.' };
    }

    setCloudError(null);
    setAuthNotice(null);
    setLinkingAccount(true);
    try {
      await applyAuthPersistence(true);
      await pushToCloud(current, brainRef.current);

      const cred = EmailAuthProvider.credential(cleanedEmail, password);
      const res = await linkWithCredential(current, cred);
      const cleanName = (displayName || '').trim().slice(0, 120);
      if (cleanName) {
        await updateProfile(res.user, { displayName: cleanName }).catch(() => {});
      }
      await res.user.reload();
      await res.user.getIdToken(true);
      setUser(res.user);
      setEmailVerified(Boolean(res.user.emailVerified));

      try {
        await sendEmailVerification(res.user);
      } catch {
        // non-fatal; user can resend on verification gate
      }

      const notice = `Account collegato a ${cleanedEmail} mantenendo lo stesso UID e tutti i tuoi dati! Controlla la tua email per confermare l’indirizzo.`;
      setAuthNotice(notice);
      return { ok: true, notice };
    } catch (err) {
      const mapped = formatFirebaseAuthError(err, 'link_email', isNativePlatform());
      setCloudError(mapped.message);
      return { ok: false, error: mapped.message };
    } finally {
      setLinkingAccount(false);
    }
  };

  const resendVerificationEmail = async () => {
    setCloudError(null);
    setAuthNotice(null);
    const current = auth.currentUser;
    if (!current) return;
    try {
      await sendEmailVerification(current);
      setAuthNotice(
        `Email di verifica inviata di nuovo a ${current.email || 'la tua casella'}. Controlla anche Spam/Promozioni.`
      );
    } catch (err) {
      const mapped = formatFirebaseAuthError(err, 'email_register', isNativePlatform());
      setCloudError(mapped.message);
    }
  };

  const reloadUserSession = async (): Promise<boolean> => {
    setCloudError(null);
    setAuthNotice(null);
    const current = auth.currentUser;
    if (!current) return false;
    try {
      await current.reload();
      await current.getIdToken(true);
      const verified = Boolean(current.emailVerified);
      setEmailVerified(verified);
      if (verified) {
        await refreshVerifiedRole(current);
        void pullAndMergeFromCloud(current, false);
        return true;
      }
      setCloudError(
        'Email non ancora verificata: apri il link ricevuto nella tua casella di posta e poi riprova.'
      );
      return false;
    } catch {
      setCloudError('Impossibile aggiornare lo stato della verifica. Riprova tra poco.');
      return false;
    }
  };

  const sendPasswordReset = async (email: string) => {
    setCloudError(null);
    setAuthNotice(null);
    const cleaned = email.trim();
    if (!cleaned) {
      setCloudError('Inserisci prima la tua email per ricevere il link di recupero password.');
      return;
    }
    try {
      await sendPasswordResetEmail(auth, cleaned);
      setAuthNotice(`Email di reimpostazione password inviata a ${cleaned}.`);
    } catch (err) {
      const mapped = formatFirebaseAuthError(err, 'reset', isNativePlatform());
      setCloudError(mapped.message);
    }
  };

  const signOutUser = async () => {
    setCloudError(null);
    setAuthNotice(null);
    await signOut(auth);
  };

  const syncNow = async () => {
    if (!canUserCloudSync(user)) return;
    await pushToCloud(user, brainRef.current);
  };

  const pullFromCloud = async () => {
    if (!canUserCloudSync(user)) return;
    await pullAndMergeFromCloud(user, true);
  };

  return {
    user,
    emailVerified,
    authReady,
    userRole,
    roleSource,
    accountStatus,
    roleLoading,
    anonymousSigningIn,
    linkingAccount,
    globalConfig,
    signupPolicy,
    keepConnected,
    setKeepConnected,
    refreshVerifiedRole: () => refreshVerifiedRole(user),
    refreshGlobalConfig: () => refreshGlobalConfig(user),
    setGlobalConfig,
    syncStatus,
    lastSyncedAt,
    cloudError,
    authNotice,
    signInAsAnonymousGuest,
    signInWithGoogle,
    signInWithEmail,
    registerWithEmail,
    linkAnonymousWithGoogle,
    linkAnonymousWithEmail,
    resendVerificationEmail,
    reloadUserSession,
    sendPasswordReset,
    signOutUser,
    syncNow,
    pullFromCloud,
  };
}
