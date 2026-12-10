import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { deleteApp, initializeApp } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  getAuth,
  sendEmailVerification,
  signOut,
  updateProfile,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  Activity,
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Edit3,
  FlaskConical,
  KeyRound,
  Link2,
  Loader2,
  LogOut,
  Mail,
  Plus,
  RefreshCw,
  Search,
  Settings2,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  UploadCloud,
  UserCheck,
  UserMinus,
  UserPlus,
  Users,
} from 'lucide-react';
import { db, firebaseConfig, FIREBASE_PROJECT_ID } from '../firebase';
import type {
  NovaAccountInviteRecord,
  NovaAccountStatus,
  NovaGlobalConfig,
  NovaIdentity,
  NovaUserAccountRecord,
  NovaUserRole,
  VoiceName,
} from '../types/nova';
import type { NovaRoleSource } from '../hooks/useFirebaseSync';
import { authorizedFetch } from '../utils/authFetch';
import { apiUrl } from '../utils/platform';
import { trackFirestoreQuotaOp } from '../utils/firebaseQuotaTracker';
import { ManagerUpdatePanel } from './ManagerUpdatePanel';
import { GithubNovaConnector } from './GithubNovaConnector';
import { UsageStatisticsSection } from './UsageStatisticsSection';
import { ManagerMonitoringSection } from './ManagerMonitoringSection';

export type ManagerSubTab = 'accounts' | 'updates' | 'monitoring' | 'settings' | 'test_mode';
type AccountFilter = 'all' | 'MANAGER' | 'USER' | 'disabled';

interface AdminOverviewData {
  appVersion: string;
  firebaseProjectId: string;
  configuredGithubRepo: string | null;
  hasGithubOAuthConfigured: boolean;
  accountsStats?: {
    total: number;
    managers: number;
    users: number;
    disabled: number;
  };
  globalConfig?: NovaGlobalConfig;
}

interface ManagerDashboardViewProps {
  currentUser: User;
  roleSource: NovaRoleSource | null;
  identity: NovaIdentity;
  globalConfig: NovaGlobalConfig | null;
  requestedTab?: ManagerSubTab | null;
  onRequestedTabHandled?: () => void;
  onUpdateIdentity: (identity: NovaIdentity) => void;
  onRefreshGlobalConfig: () => Promise<NovaGlobalConfig | null>;
  onApprovedReleasePublished?: () => Promise<void>;
  onSignOutForTest: () => Promise<void>;
}

const PRIMARY_OWNER_EMAIL = 'darksilv3r.marvel@gmail.com';
const VALID_VOICES: VoiceName[] = ['Kore', 'Zephyr', 'Puck', 'Charon', 'Fenrir'];

function clamp(val: string, max: number): string {
  return val.trim().slice(0, max);
}

function generateId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().replace(/[^a-zA-Z0-9_-]/g, '')}`.slice(0, 64);
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
}

export const ManagerDashboardView: React.FC<ManagerDashboardViewProps> = ({
  currentUser,
  roleSource,
  identity,
  globalConfig,
  requestedTab = null,
  onRequestedTabHandled,
  onUpdateIdentity,
  onRefreshGlobalConfig,
  onApprovedReleasePublished,
  onSignOutForTest,
}) => {
  const [activeTab, setActiveTab] = useState<ManagerSubTab>(requestedTab || 'accounts');
  const [githubSessionToken, setGithubSessionToken] = useState<string | null>(null);

  useEffect(() => {
    if (requestedTab) {
      setActiveTab(requestedTab);
      onRequestedTabHandled?.();
    }
  }, [requestedTab, onRequestedTabHandled]);

  // Accounts & Invites state
  const [accounts, setAccounts] = useState<NovaUserAccountRecord[]>([]);
  const [invites, setInvites] = useState<NovaAccountInviteRecord[]>([]);
  const [loadingAccounts, setLoadingAccounts] = useState(true);
  const [accountFilter, setAccountFilter] = useState<AccountFilter>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [busyUid, setBusyUid] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [usageRefreshSignal, setUsageRefreshSignal] = useState(0);

  // Create direct account form
  const [showCreateForm, setShowCreateForm] = useState(false);
  const [createEmail, setCreateEmail] = useState('');
  const [createName, setCreateName] = useState('');
  const [createPassword, setCreatePassword] = useState('');
  const [createRole, setCreateRole] = useState<NovaUserRole>('USER');
  const [createNotes, setCreateNotes] = useState('');
  const [creatingAccount, setCreatingAccount] = useState(false);

  // Create invite link form
  const [showInviteForm, setShowInviteForm] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteName, setInviteName] = useState('');
  const [inviteRole, setInviteRole] = useState<NovaUserRole>('USER');
  const [inviteNotes, setInviteNotes] = useState('');
  const [creatingInvite, setCreatingInvite] = useState(false);
  const [copiedInviteId, setCopiedInviteId] = useState<string | null>(null);

  // Inline edit user displayName / notes
  const [editingUid, setEditingUid] = useState<string | null>(null);
  const [editNameDraft, setEditNameDraft] = useState('');
  const [editNotesDraft, setEditNotesDraft] = useState('');

  // Settings & Overview state
  const [overview, setOverview] = useState<AdminOverviewData | null>(null);
  const [cfgName, setCfgName] = useState(globalConfig?.identityName || identity.name || 'NOVA');
  const [cfgPersonality, setCfgPersonality] = useState(
    globalConfig?.personality || identity.personality || ''
  );
  const [cfgVoice, setCfgVoice] = useState<VoiceName>(
    globalConfig?.voiceName || identity.voiceName || 'Kore'
  );
  const [cfgAllowSignup, setCfgAllowSignup] = useState(
    globalConfig?.allowPublicSignup !== false
  );
  const [cfgUserCodePreview, setCfgUserCodePreview] = useState(
    Boolean(globalConfig?.userCanUseCodePreview)
  );
  const [cfgUserBuilderPreview, setCfgUserBuilderPreview] = useState(
    globalConfig?.userCanUseBuilderPreview !== false
  );
  const [cfgMaintenanceNotice, setCfgMaintenanceNotice] = useState(
    globalConfig?.maintenanceNotice || ''
  );
  const [savingConfig, setSavingConfig] = useState(false);

  // Test mode diagnostics
  const [testRunning, setTestRunning] = useState(false);
  const [testResult, setTestResult] = useState<{
    meOk: boolean;
    meRole: string;
    adminOk: boolean;
    configOk: boolean;
    checkedAt: string;
  } | null>(null);

  useEffect(() => {
    if (!globalConfig) return;
    setCfgName(globalConfig.identityName || identity.name || 'NOVA');
    setCfgPersonality(globalConfig.personality ?? identity.personality ?? '');
    setCfgVoice(
      VALID_VOICES.includes(globalConfig.voiceName)
        ? globalConfig.voiceName
        : identity.voiceName || 'Kore'
    );
    setCfgAllowSignup(globalConfig.allowPublicSignup !== false);
    setCfgUserCodePreview(Boolean(globalConfig.userCanUseCodePreview));
    setCfgUserBuilderPreview(globalConfig.userCanUseBuilderPreview !== false);
    setCfgMaintenanceNotice(globalConfig.maintenanceNotice || '');
  }, [globalConfig, identity.name, identity.personality, identity.voiceName]);

  const loadDirectoryAndOverview = useCallback(async () => {
    setLoadingAccounts(true);
    try {
      const mergedMap = new Map<string, NovaUserAccountRecord>();

      // 1. Load backend server directory + overview
      const [usersResp, overviewResp] = await Promise.all([
        authorizedFetch(apiUrl('/api/admin/users'), { cache: 'no-store' }),
        authorizedFetch(apiUrl('/api/admin/overview'), { cache: 'no-store' }),
      ]);

      if (usersResp.ok) {
        const uData = (await usersResp.json()) as { users?: NovaUserAccountRecord[] };
        for (const u of uData.users || []) {
          mergedMap.set(u.uid, u);
        }
      }

      if (overviewResp.ok) {
        const oData = (await overviewResp.json()) as AdminOverviewData;
        setOverview(oData);
      }

      // 2. Load Firestore userAccounts + admins + invites (authoritative persistent cloud list)
      const [accSnap, adminsSnap, invSnap] = await Promise.all([
        getDocs(collection(db, 'userAccounts')).catch(() => null),
        getDocs(collection(db, 'admins')).catch(() => null),
        getDocs(collection(db, 'accountInvites')).catch(() => null),
      ]);
      if (accSnap) trackFirestoreQuotaOp('userAccounts', 'read', Math.max(1, accSnap.size));
      if (adminsSnap) trackFirestoreQuotaOp('admins', 'read', Math.max(1, adminsSnap.size));
      if (invSnap) trackFirestoreQuotaOp('accountInvites', 'read', Math.max(1, invSnap.size));

      const adminUids = new Set<string>();
      if (adminsSnap) {
        adminsSnap.docs.forEach((d) => adminUids.add(d.id));
      }

      if (accSnap) {
        accSnap.docs.forEach((d) => {
          const data = d.data();
          const uid = String(data.uid || d.id);
          const existing = mergedMap.get(uid);
          const email = String(data.email || existing?.email || '');
          const isOwner = email.trim().toLowerCase() === PRIMARY_OWNER_EMAIL;
          const resolvedRole: NovaUserRole =
            isOwner || adminUids.has(uid) || data.role === 'MANAGER'
              ? 'MANAGER'
              : 'USER';
          mergedMap.set(uid, {
            uid,
            email,
            displayName: String(data.displayName ?? existing?.displayName ?? ''),
            role: resolvedRole,
            status: data.status === 'disabled' && !isOwner ? 'disabled' : 'active',
            emailVerified: Boolean(data.emailVerified ?? existing?.emailVerified),
            notes:
              typeof data.notes === 'string'
                ? data.notes
                : existing?.notes,
            lastLoginAt:
              typeof data.lastLoginAt === 'string'
                ? data.lastLoginAt
                : existing?.lastLoginAt,
            createdByUid: String(data.createdByUid || existing?.createdByUid || uid),
          });
        });
      }

      // Ensure active Manager is always visible in directory
      if (!mergedMap.has(currentUser.uid)) {
        mergedMap.set(currentUser.uid, {
          uid: currentUser.uid,
          email: currentUser.email || '',
          displayName: currentUser.displayName || 'Manager',
          role: 'MANAGER',
          status: 'active',
          emailVerified: currentUser.emailVerified,
          createdByUid: currentUser.uid,
          lastLoginAt: new Date().toISOString(),
        });
      }

      const list = Array.from(mergedMap.values()).sort((a, b) => {
        if (a.role !== b.role) return a.role === 'MANAGER' ? -1 : 1;
        return (b.lastLoginAt || '').localeCompare(a.lastLoginAt || '');
      });
      setAccounts(list);

      if (invSnap) {
        const invList: NovaAccountInviteRecord[] = invSnap.docs
          .map((d) => {
            const data = d.data();
            return {
              id: d.id,
              email: String(data.email || ''),
              displayName: String(data.displayName || ''),
              intendedRole: (data.intendedRole === 'MANAGER' ? 'MANAGER' : 'USER') as NovaUserRole,
              status: (
                data.status === 'accepted' || data.status === 'revoked'
                  ? data.status
                  : 'pending'
              ) as 'pending' | 'accepted' | 'revoked',
              invitedByUid: String(data.invitedByUid || ''),
              acceptedByUid:
                typeof data.acceptedByUid === 'string' ? data.acceptedByUid : undefined,
              notes: typeof data.notes === 'string' ? data.notes : undefined,
            };
          })
          .sort((a, b) => a.status.localeCompare(b.status));
        setInvites(invList);
      }
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Errore caricamento elenco account.',
      });
    } finally {
      setLoadingAccounts(false);
    }
  }, [currentUser.displayName, currentUser.email, currentUser.emailVerified, currentUser.uid]);

  useEffect(() => {
    void loadDirectoryAndOverview();
  }, [loadDirectoryAndOverview]);

  const stats = useMemo(() => {
    return {
      total: accounts.length,
      managers: accounts.filter((a) => a.role === 'MANAGER').length,
      users: accounts.filter((a) => a.role === 'USER').length,
      disabled: accounts.filter((a) => a.status === 'disabled').length,
    };
  }, [accounts]);

  const filteredAccounts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return accounts.filter((acc) => {
      if (accountFilter === 'MANAGER' && acc.role !== 'MANAGER') return false;
      if (accountFilter === 'USER' && acc.role !== 'USER') return false;
      if (accountFilter === 'disabled' && acc.status !== 'disabled') return false;
      if (!q) return true;
      return (
        acc.email.toLowerCase().includes(q) ||
        acc.displayName.toLowerCase().includes(q) ||
        acc.uid.toLowerCase().includes(q) ||
        (acc.notes || '').toLowerCase().includes(q)
      );
    });
  }, [accounts, accountFilter, searchQuery]);

  // Create account directly using an isolated secondary Firebase Auth app instance
  // so the active Manager session is never replaced or signed out.
  const handleCreateDirectAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const email = clamp(createEmail, 320);
    const displayName = clamp(createName, 120);
    const notes = clamp(createNotes, 500);

    if (!email || !email.includes('@')) {
      setFeedback({ type: 'err', text: 'Inserisci un indirizzo email valido.' });
      return;
    }
    if (createPassword.length < 6) {
      setFeedback({ type: 'err', text: 'La password iniziale deve avere almeno 6 caratteri.' });
      return;
    }

    setCreatingAccount(true);
    let secondaryApp: ReturnType<typeof initializeApp> | null = null;
    try {
      secondaryApp = initializeApp(firebaseConfig, `NovaAdminCreator_${Date.now()}`);
      const secondaryAuth = getAuth(secondaryApp);
      const cred = await createUserWithEmailAndPassword(secondaryAuth, email, createPassword);
      if (displayName) {
        await updateProfile(cred.user, { displayName }).catch(() => {});
      }
      await sendEmailVerification(cred.user).catch(() => {});
      const newUid = cred.user.uid;
      await signOut(secondaryAuth).catch(() => {});

      await setDoc(doc(db, 'userAccounts', newUid), {
        uid: newUid,
        email,
        displayName: displayName || email.split('@')[0],
        role: createRole,
        status: 'active',
        emailVerified: false,
        ...(notes ? { notes } : {}),
        createdByUid: currentUser.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      trackFirestoreQuotaOp('userAccounts', 'write', 1);

      if (createRole === 'MANAGER') {
        await setDoc(doc(db, 'admins', newUid), {
          uid: newUid,
          grantedByUid: currentUser.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        trackFirestoreQuotaOp('admins', 'write', 1);
      }

      await authorizedFetch(apiUrl('/api/admin/users/register-created'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          uid: newUid,
          email,
          displayName: displayName || email.split('@')[0],
          role: createRole,
          emailVerified: false,
          notes,
        }),
      });

      setCreateEmail('');
      setCreateName('');
      setCreatePassword('');
      setCreateNotes('');
      setCreateRole('USER');
      setShowCreateForm(false);
      setFeedback({
        type: 'ok',
        text: `Account ${email} (${createRole}) creato con successo. Email di verifica inviata all’indirizzo indicato.`,
      });
      await loadDirectoryAndOverview();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setFeedback({
        type: 'err',
        text: msg.includes('email-already-in-use')
          ? 'Esiste già un account Firebase con questa email.'
          : msg.includes('operation-not-allowed')
            ? 'Provider Email/Password non abilitato su Firebase Console → Authentication → Sign-in method.'
            : `Creazione account non riuscita: ${msg}`,
      });
    } finally {
      if (secondaryApp) {
        await deleteApp(secondaryApp).catch(() => {});
      }
      setCreatingAccount(false);
    }
  };

  const handleCreateInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    const email = clamp(inviteEmail, 320);
    const displayName = clamp(inviteName, 120);
    const notes = clamp(inviteNotes, 500);

    if (!email || !email.includes('@')) {
      setFeedback({ type: 'err', text: 'Inserisci un’email valida per l’invito.' });
      return;
    }

    setCreatingInvite(true);
    try {
      const inviteId = generateId('inv');
      await setDoc(doc(db, 'accountInvites', inviteId), {
        email,
        displayName,
        intendedRole: inviteRole,
        status: 'pending',
        invitedByUid: currentUser.uid,
        ...(notes ? { notes } : {}),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      trackFirestoreQuotaOp('accountInvites', 'write', 1);
      setInviteEmail('');
      setInviteName('');
      setInviteNotes('');
      setInviteRole('USER');
      setShowInviteForm(false);
      setFeedback({
        type: 'ok',
        text: `Invito generato per ${email}. Copia e condividi il link dalla lista sottostante.`,
      });
      await loadDirectoryAndOverview();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Errore creazione invito.',
      });
    } finally {
      setCreatingInvite(false);
    }
  };

  const handleCopyInviteLink = async (inv: NovaAccountInviteRecord) => {
    const url = `${window.location.origin}/?inviteId=${encodeURIComponent(
      inv.id
    )}&inviteEmail=${encodeURIComponent(inv.email)}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedInviteId(inv.id);
      window.setTimeout(() => setCopiedInviteId(null), 2200);
    } catch {
      setFeedback({ type: 'ok', text: `Link invito: ${url}` });
    }
  };

  const handleRevokeInvite = async (inv: NovaAccountInviteRecord) => {
    try {
      await updateDoc(doc(db, 'accountInvites', inv.id), {
        status: 'revoked',
        updatedAt: serverTimestamp(),
      });
      trackFirestoreQuotaOp('accountInvites', 'write', 1);
      await loadDirectoryAndOverview();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Impossibile revocare l’invito.',
      });
    }
  };

  const handleToggleRole = async (acc: NovaUserAccountRecord) => {
    const nextRole: NovaUserRole = acc.role === 'MANAGER' ? 'USER' : 'MANAGER';
    const isPrimaryOwner = acc.email.trim().toLowerCase() === PRIMARY_OWNER_EMAIL;
    if (isPrimaryOwner && nextRole !== 'MANAGER') {
      setFeedback({
        type: 'err',
        text: 'Il proprietario principale non può essere declassato da Manager.',
      });
      return;
    }
    if (acc.uid === currentUser.uid && nextRole !== 'MANAGER') {
      setFeedback({
        type: 'err',
        text: 'Non puoi rimuovere il ruolo Manager dal tuo account attualmente connesso.',
      });
      return;
    }

    setBusyUid(acc.uid);
    setFeedback(null);
    try {
      // 1. Update Firestore admins/{uid}
      const adminRef = doc(db, 'admins', acc.uid);
      if (nextRole === 'MANAGER') {
        const existingAdmin = await getDoc(adminRef);
        trackFirestoreQuotaOp('admins', 'read', 1);
        if (existingAdmin.exists()) {
          await updateDoc(adminRef, {
            grantedByUid: currentUser.uid,
            updatedAt: serverTimestamp(),
          });
        } else {
          await setDoc(adminRef, {
            uid: acc.uid,
            grantedByUid: currentUser.uid,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
        trackFirestoreQuotaOp('admins', 'write', 1);
      } else {
        await deleteDoc(adminRef)
          .then(() => trackFirestoreQuotaOp('admins', 'delete', 1))
          .catch(() => {});
      }

      // 2. Update Firestore userAccounts/{uid}
      const userAccRef = doc(db, 'userAccounts', acc.uid);
      const userSnap = await getDoc(userAccRef);
      trackFirestoreQuotaOp('userAccounts', 'read', 1);
      if (userSnap.exists()) {
        await updateDoc(userAccRef, {
          role: nextRole,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(userAccRef, {
          uid: acc.uid,
          email: acc.email || `${acc.uid}@nova.local`,
          displayName: acc.displayName || '',
          role: nextRole,
          status: acc.status || 'active',
          emailVerified: acc.emailVerified,
          createdByUid: currentUser.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      trackFirestoreQuotaOp('userAccounts', 'write', 1);

      // 3. Synchronize server backend directory + Custom Claims
      const resp = await authorizedFetch(apiUrl('/api/admin/users/role'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ uid: acc.uid, email: acc.email, role: nextRole }),
      });
      if (!resp.ok) {
        const errData = (await resp.json().catch(() => ({}))) as { error?: string };
        throw new Error(errData.error || 'Errore aggiornamento ruolo lato server.');
      }

      setFeedback({
        type: 'ok',
        text: `Ruolo di ${acc.email || acc.uid} aggiornato a ${nextRole}.`,
      });
      await loadDirectoryAndOverview();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Errore modifica ruolo account.',
      });
    } finally {
      setBusyUid(null);
    }
  };

  const handleToggleStatus = async (acc: NovaUserAccountRecord) => {
    const nextStatus: NovaAccountStatus = acc.status === 'disabled' ? 'active' : 'disabled';
    if (acc.email.trim().toLowerCase() === PRIMARY_OWNER_EMAIL && nextStatus === 'disabled') {
      setFeedback({
        type: 'err',
        text: 'Impossibile disattivare l’account proprietario principale.',
      });
      return;
    }
    if (acc.uid === currentUser.uid && nextStatus === 'disabled') {
      setFeedback({
        type: 'err',
        text: 'Non puoi disattivare il tuo account mentre sei connesso.',
      });
      return;
    }

    setBusyUid(acc.uid);
    setFeedback(null);
    try {
      const userAccRef = doc(db, 'userAccounts', acc.uid);
      const snap = await getDoc(userAccRef);
      trackFirestoreQuotaOp('userAccounts', 'read', 1);
      if (snap.exists()) {
        await updateDoc(userAccRef, {
          status: nextStatus,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(userAccRef, {
          uid: acc.uid,
          email: acc.email || `${acc.uid}@nova.local`,
          displayName: acc.displayName || '',
          role: acc.role,
          status: nextStatus,
          emailVerified: acc.emailVerified,
          createdByUid: currentUser.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      trackFirestoreQuotaOp('userAccounts', 'write', 1);

      const resp = await authorizedFetch(apiUrl('/api/admin/users/status'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          uid: acc.uid,
          email: acc.email,
          status: nextStatus,
          role: acc.role,
        }),
      });
      if (!resp.ok) {
        const errData = (await resp.json().catch(() => ({}))) as { error?: string };
        throw new Error(errData.error || 'Errore aggiornamento stato account.');
      }

      setFeedback({
        type: 'ok',
        text:
          nextStatus === 'disabled'
            ? `Account ${acc.email || acc.uid} disattivato.`
            : `Account ${acc.email || acc.uid} riattivato.`,
      });
      await loadDirectoryAndOverview();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Errore modifica stato account.',
      });
    } finally {
      setBusyUid(null);
    }
  };

  const handleSaveAccountDetails = async (acc: NovaUserAccountRecord) => {
    setBusyUid(acc.uid);
    setFeedback(null);
    const cleanName = clamp(editNameDraft, 120);
    const cleanNotes = clamp(editNotesDraft, 500);
    try {
      const userAccRef = doc(db, 'userAccounts', acc.uid);
      const snap = await getDoc(userAccRef);
      trackFirestoreQuotaOp('userAccounts', 'read', 1);
      if (snap.exists()) {
        await updateDoc(userAccRef, {
          displayName: cleanName,
          notes: cleanNotes,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(userAccRef, {
          uid: acc.uid,
          email: acc.email || `${acc.uid}@nova.local`,
          displayName: cleanName,
          role: acc.role,
          status: acc.status,
          emailVerified: acc.emailVerified,
          notes: cleanNotes,
          createdByUid: currentUser.uid,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      }
      trackFirestoreQuotaOp('userAccounts', 'write', 1);

      await authorizedFetch(apiUrl('/api/admin/users/status'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          uid: acc.uid,
          email: acc.email,
          status: acc.status,
          role: acc.role,
          displayName: cleanName,
          notes: cleanNotes,
        }),
      });

      setEditingUid(null);
      setFeedback({
        type: 'ok',
        text: `Dettagli account ${acc.email || acc.uid} aggiornati.`,
      });
      await loadDirectoryAndOverview();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Errore salvataggio dettagli account.',
      });
    } finally {
      setBusyUid(null);
    }
  };

  const handleSaveGlobalConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingConfig(true);
    setFeedback(null);
    const cleanName = clamp(cfgName, 80) || 'NOVA';
    const cleanPersonality = clamp(cfgPersonality, 1000);
    const cleanNotice = clamp(cfgMaintenanceNotice, 500);

    try {
      // 1. Update local Manager brain identity
      onUpdateIdentity({
        name: cleanName,
        personality: cleanPersonality,
        voiceName: cfgVoice,
      });

      // 2. Persist in Firestore appConfig/globalSettings
      const cfgRef = doc(db, 'appConfig', 'globalSettings');
      const existing = await getDoc(cfgRef);
      trackFirestoreQuotaOp('appConfig', 'read', 1);
      const payload = {
        identityName: cleanName,
        personality: cleanPersonality,
        voiceName: cfgVoice,
        allowPublicSignup: cfgAllowSignup,
        userCanUseCodePreview: cfgUserCodePreview,
        userCanUseBuilderPreview: cfgUserBuilderPreview,
        maintenanceNotice: cleanNotice,
        updatedByUid: currentUser.uid,
        updatedAt: serverTimestamp(),
      };
      if (existing.exists()) {
        await updateDoc(cfgRef, payload);
      } else {
        await setDoc(cfgRef, {
          ...payload,
          createdAt: serverTimestamp(),
        });
      }
      trackFirestoreQuotaOp('appConfig', 'write', 1);

      // 3. Persist on Node/Express backend
      const resp = await authorizedFetch(apiUrl('/api/admin/config'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          identityName: cleanName,
          personality: cleanPersonality,
          voiceName: cfgVoice,
          allowPublicSignup: cfgAllowSignup,
          userCanUseCodePreview: cfgUserCodePreview,
          userCanUseBuilderPreview: cfgUserBuilderPreview,
          maintenanceNotice: cleanNotice,
        }),
      });
      if (!resp.ok) {
        const errData = (await resp.json().catch(() => ({}))) as { error?: string };
        throw new Error(errData.error || 'Errore salvataggio configurazione server.');
      }

      await onRefreshGlobalConfig();
      await loadDirectoryAndOverview();
      setFeedback({
        type: 'ok',
        text: 'Configurazione globale NOVA salvata e applicata per tutti gli account Utente.',
      });
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Errore salvataggio impostazioni globali.',
      });
    } finally {
      setSavingConfig(false);
    }
  };

  const handleRunPermissionSelfCheck = async () => {
    setTestRunning(true);
    try {
      const [meRes, adminRes, cfgRes] = await Promise.all([
        authorizedFetch(apiUrl('/api/auth/me'), { cache: 'no-store' }),
        authorizedFetch(apiUrl('/api/admin/overview'), { cache: 'no-store' }),
        authorizedFetch(apiUrl('/api/app-config'), { cache: 'no-store' }),
      ]);
      const meData = meRes.ok ? ((await meRes.json()) as { role?: string }) : {};
      setTestResult({
        meOk: meRes.ok,
        meRole: meData.role || 'Sconosciuto',
        adminOk: adminRes.ok,
        configOk: cfgRes.ok,
        checkedAt: new Date().toLocaleTimeString('it-IT'),
      });
    } finally {
      setTestRunning(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Banner */}
      <section className="rounded-2xl border border-[#4F6DF5]/35 bg-[#121826] p-5 sm:p-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-start gap-3.5">
            <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#4F6DF5]/15 text-[#8CA4FF]">
              <ShieldCheck className="h-6 w-6" />
            </span>
            <div>
              <p className="text-xs font-semibold uppercase tracking-wider text-[#8CA4FF]">
                PANNELLO MANAGER
              </p>
              <h1 className="mt-0.5 text-xl sm:text-2xl font-semibold text-[#EDF1FA]">
                Amministrazione Account, Configurazioni & Test Ruoli
              </h1>
              <p className="mt-1 text-xs text-[#9BAAC4]">
                Sessione Manager verificata: <span className="font-mono text-[#CBD5E1]">{currentUser.email}</span> ·
                Progetto <span className="font-mono text-[#CBD5E1]">{FIREBASE_PROJECT_ID}</span>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={loadingAccounts}
              onClick={() => {
                setUsageRefreshSignal((s) => s + 1);
                void loadDirectoryAndOverview();
              }}
              className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-white/12 bg-[#161E31] px-3.5 py-2 text-xs font-medium text-[#CBD5E1] hover:bg-[#1E2942] hover:text-white cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingAccounts ? 'animate-spin' : ''}`} />
              <span>Aggiorna</span>
            </button>
            <button
              type="button"
              onClick={() => void onSignOutForTest()}
              className="min-h-[40px] inline-flex items-center gap-1.5 rounded-xl border border-amber-500/35 bg-amber-950/25 px-3.5 py-2 text-xs font-semibold text-amber-200 hover:bg-amber-950/45 cursor-pointer"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>Testa come Utente</span>
            </button>
          </div>
        </div>

        {/* Sub-Navigation */}
        <div className="mt-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2 rounded-xl border border-white/10 bg-[#0E1420] p-1.5">
          <button
            type="button"
            onClick={() => setActiveTab('accounts')}
            className={`min-h-[42px] inline-flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
              activeTab === 'accounts'
                ? 'bg-[#4F6DF5] text-white'
                : 'text-[#9BAAC4] hover:text-white'
            }`}
          >
            <Users className="h-4 w-4" />
            <span>Account ({stats.total})</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('updates')}
            className={`min-h-[42px] inline-flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
              activeTab === 'updates'
                ? 'bg-emerald-600 text-white'
                : 'text-emerald-300 hover:text-white'
            }`}
          >
            <UploadCloud className="h-4 w-4" />
            <span>Aggiornamenti & GitHub</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('monitoring')}
            className={`min-h-[42px] inline-flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
              activeTab === 'monitoring'
                ? 'bg-[#4F6DF5] text-white'
                : 'text-[#9BAAC4] hover:text-white'
            }`}
          >
            <Activity className="h-4 w-4" />
            <span>Monitoraggio</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('settings')}
            className={`min-h-[42px] inline-flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
              activeTab === 'settings'
                ? 'bg-[#4F6DF5] text-white'
                : 'text-[#9BAAC4] hover:text-white'
            }`}
          >
            <Sliders className="h-4 w-4" />
            <span>Configurazioni</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('test_mode')}
            className={`min-h-[42px] inline-flex items-center justify-center gap-2 rounded-lg px-3 py-2 text-xs sm:text-sm font-semibold transition-colors cursor-pointer ${
              activeTab === 'test_mode'
                ? 'bg-[#4F6DF5] text-white'
                : 'text-[#9BAAC4] hover:text-white'
            }`}
          >
            <FlaskConical className="h-4 w-4" />
            <span>Test Accessi</span>
          </button>
        </div>
      </section>

      {feedback && (
        <div
          className={`flex items-start gap-2.5 rounded-xl border px-4 py-3 text-xs ${
            feedback.type === 'ok'
              ? 'border-emerald-500/40 bg-emerald-950/25 text-emerald-100'
              : 'border-rose-500/40 bg-rose-950/25 text-rose-100'
          }`}
        >
          {feedback.type === 'ok' ? (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
          ) : (
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
          )}
          <span>{feedback.text}</span>
        </div>
      )}

      {/* TAB 1: ACCOUNTS & INVITES */}
      {activeTab === 'accounts' && (
        <div className="space-y-6">
          {/* Metrics Strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="rounded-xl border border-white/10 bg-[#121826] p-4">
              <p className="text-xs text-[#9BAAC4]">Account totali</p>
              <p className="mt-1 font-display text-2xl font-semibold text-[#EDF1FA] tabular-nums">
                {stats.total}
              </p>
            </div>
            <div className="rounded-xl border border-[#4F6DF5]/30 bg-[#121826] p-4">
              <p className="text-xs text-[#8CA4FF]">Manager</p>
              <p className="mt-1 font-display text-2xl font-semibold text-[#EDF1FA] tabular-nums">
                {stats.managers}
              </p>
            </div>
            <div className="rounded-xl border border-emerald-500/30 bg-[#121826] p-4">
              <p className="text-xs text-emerald-300">Utenti standard</p>
              <p className="mt-1 font-display text-2xl font-semibold text-[#EDF1FA] tabular-nums">
                {stats.users}
              </p>
            </div>
            <div className="rounded-xl border border-rose-500/25 bg-[#121826] p-4">
              <p className="text-xs text-rose-300">Disattivati</p>
              <p className="mt-1 font-display text-2xl font-semibold text-[#EDF1FA] tabular-nums">
                {stats.disabled}
              </p>
            </div>
          </div>

          {/* Usage Statistics Section (Daily Active Users & AI Token Consumption Bar Chart) */}
          <UsageStatisticsSection
            managerUid={currentUser.uid}
            accounts={accounts}
            refreshSignal={usageRefreshSignal}
          />

          {/* Action Toolbar */}
          <section className="rounded-2xl border border-white/10 bg-[#121826] p-5 space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowCreateForm((v) => !v);
                    setShowInviteForm(false);
                  }}
                  className="min-h-[42px] inline-flex items-center gap-2 rounded-xl bg-[#4F6DF5] px-4 py-2 text-xs font-semibold text-white hover:bg-[#5F7BFF] cursor-pointer"
                >
                  <UserPlus className="h-4 w-4" />
                  <span>{showCreateForm ? 'Chiudi modulo nuovo account' : 'Crea Nuovo Account'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setShowInviteForm((v) => !v);
                    setShowCreateForm(false);
                  }}
                  className="min-h-[42px] inline-flex items-center gap-2 rounded-xl border border-white/12 bg-[#161E31] px-4 py-2 text-xs font-semibold text-[#EDF1FA] hover:bg-[#1E2942] cursor-pointer"
                >
                  <Link2 className="h-4 w-4 text-[#8CA4FF]" />
                  <span>{showInviteForm ? 'Chiudi invito' : 'Invita Utente (Link)'}</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative flex-1 min-w-[210px]">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[#64748B]" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Cerca email, nome o UID..."
                    className="min-h-[40px] w-full rounded-xl border border-white/12 bg-[#0E1420] pl-9 pr-3 text-xs text-[#EDF1FA] placeholder:text-[#64748B] focus:border-[#4F6DF5] focus:outline-none"
                  />
                </div>

                <select
                  aria-label="Filtra ruoli account"
                  value={accountFilter}
                  onChange={(e) => setAccountFilter(e.target.value as AccountFilter)}
                  className="min-h-[40px] rounded-xl border border-white/12 bg-[#0E1420] px-3 text-xs text-[#EDF1FA] focus:border-[#4F6DF5] focus:outline-none"
                >
                  <option value="all">Tutti i ruoli</option>
                  <option value="MANAGER">Solo Manager</option>
                  <option value="USER">Solo Utenti</option>
                  <option value="disabled">Disattivati</option>
                </select>
              </div>
            </div>

            {/* Direct Account Creator Form */}
            {showCreateForm && (
              <form
                onSubmit={(e) => void handleCreateDirectAccount(e)}
                className="rounded-xl border border-[#4F6DF5]/35 bg-[#0E1420] p-4 space-y-3"
              >
                <div>
                  <h3 className="text-sm font-semibold text-[#EDF1FA]">
                    Crea un account Firebase senza uscire dalla sessione Manager
                  </h3>
                  <p className="mt-0.5 text-xs text-[#9BAAC4]">
                    L’account riceverà un link di verifica email e avrà subito il ruolo selezionato.
                  </p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] text-[#9BAAC4] mb-1">Email *</label>
                    <input
                      type="email"
                      required
                      value={createEmail}
                      onChange={(e) => setCreateEmail(e.target.value)}
                      placeholder="utente.prova@esempio.com"
                      className="min-h-[40px] w-full rounded-xl border border-white/12 bg-[#121826] px-3 text-xs text-[#EDF1FA] focus:border-[#4F6DF5] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#9BAAC4] mb-1">Nome visualizzato</label>
                    <input
                      type="text"
                      value={createName}
                      onChange={(e) => setCreateName(e.target.value)}
                      placeholder="Es. Account Test Utente"
                      className="min-h-[40px] w-full rounded-xl border border-white/12 bg-[#121826] px-3 text-xs text-[#EDF1FA] focus:border-[#4F6DF5] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#9BAAC4] mb-1">Password iniziale * (min. 6 caratteri)</label>
                    <input
                      type="password"
                      required
                      minLength={6}
                      value={createPassword}
                      onChange={(e) => setCreatePassword(e.target.value)}
                      placeholder="Password sicura temporanea"
                      className="min-h-[40px] w-full rounded-xl border border-white/12 bg-[#121826] px-3 text-xs text-[#EDF1FA] focus:border-[#4F6DF5] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-[#9BAAC4] mb-1">Ruolo assegnato</label>
                    <select
                      value={createRole}
                      onChange={(e) => setCreateRole(e.target.value as NovaUserRole)}
                      className="min-h-[40px] w-full rounded-xl border border-white/12 bg-[#121826] px-3 text-xs text-[#EDF1FA] focus:border-[#4F6DF5] focus:outline-none"
                    >
                      <option value="USER">UTENTE (solo uso app)</option>
                      <option value="MANAGER">MANAGER (controllo completo)</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] text-[#9BAAC4] mb-1">Note amministrative (opzionale)</label>
                  <input
                    type="text"
                    value={createNotes}
                    onChange={(e) => setCreateNotes(e.target.value)}
                    placeholder="Es. Account Android dedicato al test"
                    className="min-h-[40px] w-full rounded-xl border border-white/12 bg-[#121826] px-3 text-xs text-[#EDF1FA] focus:border-[#4F6DF5] focus:outline-none"
                  />
                </div>

                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowCreateForm(false)}
                    className="min-h-[40px] rounded-xl border border-white/12 px-4 py-2 text-xs text-[#CBD5E1] cursor-pointer"
                  >
                    Annulla
                  </button>
                  <button
                    type="submit"
                    disabled={creatingAccount}
                    className="min-h-[40px] inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-60 cursor-pointer"
                  >
                    {creatingAccount ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        <span>Creazione in corso...</span>
                      </>
                    ) : (
                      <>
                        <Plus className="h-3.5 w-3.5" />
                        <span>Crea Account Ora</span>
                      </>
                    )}
                  </button>
                </div>
              </form>
            )}

            {/* Invite Link Form */}
            {showInviteForm && (
              <form
                onSubmit={(e) => void handleCreateInvite(e)}
                className="rounded-xl border border-emerald-500/35 bg-[#0E1420] p-4 space-y-3"
              >
                <div>
                  <h3 className="text-sm font-semibold text-[#EDF1FA]">
                    Genera link di invito personalizzato
                  </h3>
                  <p className="mt-0.5 text-xs text-[#9BAAC4]">
                    Precompila l’email dell’utente alla schermata di registrazione e registra l’invito in Firestore.
                  </p>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <input
                    type="email"
                    required
                    value={inviteEmail}
                    onChange={(e) => setInviteEmail(e.target.value)}
                    placeholder="Email destinatario *"
                    className="min-h-[40px] rounded-xl border border-white/12 bg-[#121826] px-3 text-xs text-[#EDF1FA]"
                  />
                  <input
                    type="text"
                    value={inviteName}
                    onChange={(e) => setInviteName(e.target.value)}
                    placeholder="Nome (opzionale)"
                    className="min-h-[40px] rounded-xl border border-white/12 bg-[#121826] px-3 text-xs text-[#EDF1FA]"
                  />
                  <select
                    value={inviteRole}
                    onChange={(e) => setInviteRole(e.target.value as NovaUserRole)}
                    className="min-h-[40px] rounded-xl border border-white/12 bg-[#121826] px-3 text-xs text-[#EDF1FA]"
                  >
                    <option value="USER">Ruolo previsto: UTENTE</option>
                    <option value="MANAGER">Ruolo previsto: MANAGER</option>
                  </select>
                </div>

                <div className="flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={inviteNotes}
                    onChange={(e) => setInviteNotes(e.target.value)}
                    placeholder="Note invito (opzionale)"
                    className="min-h-[40px] flex-1 rounded-xl border border-white/12 bg-[#121826] px-3 text-xs text-[#EDF1FA]"
                  />
                  <button
                    type="submit"
                    disabled={creatingInvite}
                    className="min-h-[40px] inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500 cursor-pointer"
                  >
                    {creatingInvite ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Mail className="h-3.5 w-3.5" />}
                    <span>Genera Invito</span>
                  </button>
                </div>
              </form>
            )}

            {/* Account List */}
            {loadingAccounts ? (
              <div className="flex items-center justify-center gap-2 py-8 text-xs text-[#9BAAC4]">
                <Loader2 className="h-4 w-4 animate-spin text-[#8CA4FF]" />
                <span>Caricamento elenco account...</span>
              </div>
            ) : filteredAccounts.length === 0 ? (
              <p className="rounded-xl border border-white/8 bg-[#0E1420] p-6 text-center text-xs text-[#9BAAC4]">
                Nessun account corrisponde ai filtri selezionati.
              </p>
            ) : (
              <div className="space-y-2.5">
                {filteredAccounts.map((acc) => {
                  const isSelf = acc.uid === currentUser.uid;
                  const isPrimaryOwner =
                    acc.email.trim().toLowerCase() === PRIMARY_OWNER_EMAIL;
                  const isBusy = busyUid === acc.uid;
                  const isEditing = editingUid === acc.uid;

                  return (
                    <div
                      key={acc.uid}
                      className="rounded-xl border border-white/10 bg-[#0E1420] p-4 space-y-3"
                    >
                      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold text-[#EDF1FA] break-all">
                              {acc.email || acc.uid}
                            </span>

                            <span
                              className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                                acc.role === 'MANAGER'
                                  ? 'border-[#4F6DF5]/45 bg-[#4F6DF5]/15 text-[#CBD8FF]'
                                  : 'border-emerald-500/35 bg-emerald-950/35 text-emerald-200'
                              }`}
                            >
                              {acc.role === 'MANAGER' ? 'MANAGER' : 'UTENTE'}
                            </span>

                            <span
                              className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-medium ${
                                acc.status === 'disabled'
                                  ? 'border-rose-500/40 bg-rose-950/35 text-rose-200'
                                  : 'border-white/15 bg-[#121826] text-[#CBD5E1]'
                              }`}
                            >
                              {acc.status === 'disabled' ? 'Disattivato' : 'Attivo'}
                            </span>

                            {isSelf && (
                              <span className="rounded-md border border-white/15 bg-[#161E31] px-2 py-0.5 text-[10px] text-[#9BAAC4]">
                                Sessione corrente
                              </span>
                            )}
                          </div>

                          <p className="text-xs text-[#9BAAC4]">
                            {acc.displayName ? `${acc.displayName} · ` : ''}
                            UID: <span className="font-mono text-[#CBD5E1]">{acc.uid}</span> ·{' '}
                            {acc.emailVerified ? 'Email verificata' : 'In attesa verifica email'}
                            {acc.lastLoginAt
                              ? ` · Ultimo accesso: ${new Date(acc.lastLoginAt).toLocaleString('it-IT')}`
                              : ''}
                          </p>
                          {acc.notes && (
                            <p className="text-xs text-[#8CA4FF]">Note: {acc.notes}</p>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => {
                              if (isEditing) {
                                setEditingUid(null);
                              } else {
                                setEditingUid(acc.uid);
                                setEditNameDraft(acc.displayName || '');
                                setEditNotesDraft(acc.notes || '');
                              }
                            }}
                            className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-white/12 bg-[#121826] px-3 py-1.5 text-xs text-[#CBD5E1] hover:bg-[#182135] cursor-pointer"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                            <span>{isEditing ? 'Chiudi' : 'Modifica'}</span>
                          </button>

                          {!isPrimaryOwner && !isSelf && (
                            <>
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleToggleRole(acc)}
                                className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-[#4F6DF5]/40 bg-[#4F6DF5]/15 px-3 py-1.5 text-xs font-semibold text-[#CBD8FF] hover:bg-[#4F6DF5]/25 disabled:opacity-50 cursor-pointer"
                              >
                                <KeyRound className="h-3.5 w-3.5" />
                                <span>
                                  {acc.role === 'MANAGER'
                                    ? 'Revoca Manager'
                                    : 'Promuovi a Manager'}
                                </span>
                              </button>

                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleToggleStatus(acc)}
                                className={`min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold disabled:opacity-50 cursor-pointer ${
                                  acc.status === 'disabled'
                                    ? 'border-emerald-500/40 bg-emerald-950/35 text-emerald-200 hover:bg-emerald-950/55'
                                    : 'border-rose-500/40 bg-rose-950/35 text-rose-200 hover:bg-rose-950/55'
                                }`}
                              >
                                {acc.status === 'disabled' ? (
                                  <>
                                    <UserCheck className="h-3.5 w-3.5" />
                                    <span>Riattiva</span>
                                  </>
                                ) : (
                                  <>
                                    <UserMinus className="h-3.5 w-3.5" />
                                    <span>Disattiva</span>
                                  </>
                                )}
                              </button>
                            </>
                          )}
                        </div>
                      </div>

                      {isEditing && (
                        <div className="border-t border-white/8 pt-3 grid grid-cols-1 sm:grid-cols-3 gap-2.5 items-end">
                          <div>
                            <label className="block text-[11px] text-[#9BAAC4] mb-1">
                              Nome visualizzato
                            </label>
                            <input
                              type="text"
                              value={editNameDraft}
                              onChange={(e) => setEditNameDraft(e.target.value)}
                              className="min-h-[38px] w-full rounded-lg border border-white/12 bg-[#121826] px-3 text-xs text-[#EDF1FA]"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] text-[#9BAAC4] mb-1">
                              Note Manager
                            </label>
                            <input
                              type="text"
                              value={editNotesDraft}
                              onChange={(e) => setEditNotesDraft(e.target.value)}
                              className="min-h-[38px] w-full rounded-lg border border-white/12 bg-[#121826] px-3 text-xs text-[#EDF1FA]"
                            />
                          </div>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleSaveAccountDetails(acc)}
                            className="min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#4F6DF5] px-3 text-xs font-semibold text-white hover:bg-[#5F7BFF] cursor-pointer"
                          >
                            <Check className="h-3.5 w-3.5" />
                            <span>Salva modifiche</span>
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Pending / Recent Invites */}
          {invites.length > 0 && (
            <section className="rounded-2xl border border-white/10 bg-[#121826] p-5 space-y-3">
              <h3 className="text-sm font-semibold text-[#EDF1FA]">
                Inviti inviati ({invites.length})
              </h3>
              <div className="space-y-2">
                {invites.map((inv) => (
                  <div
                    key={inv.id}
                    className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-xl border border-white/8 bg-[#0E1420] px-4 py-3 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold text-[#EDF1FA] truncate">
                        {inv.email}{' '}
                        <span className="font-normal text-[#9BAAC4]">
                          ({inv.intendedRole} · {inv.status})
                        </span>
                      </p>
                      {inv.notes && (
                        <p className="text-[11px] text-[#8CA4FF] truncate">{inv.notes}</p>
                      )}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {inv.status === 'pending' && (
                        <>
                          <button
                            type="button"
                            onClick={() => void handleCopyInviteLink(inv)}
                            className="min-h-[34px] inline-flex items-center gap-1.5 rounded-lg border border-white/12 bg-[#161E31] px-3 text-xs text-[#EDF1FA] hover:bg-[#1E2942] cursor-pointer"
                          >
                            {copiedInviteId === inv.id ? (
                              <>
                                <Check className="h-3.5 w-3.5 text-emerald-400" />
                                <span>Copiato</span>
                              </>
                            ) : (
                              <>
                                <Copy className="h-3.5 w-3.5 text-[#8CA4FF]" />
                                <span>Copia link invito</span>
                              </>
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleRevokeInvite(inv)}
                            className="min-h-[34px] rounded-lg border border-rose-500/35 px-3 text-xs text-rose-200 hover:bg-rose-950/35 cursor-pointer"
                          >
                            Revoca
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      )}

      {/* TAB 2: MONITORING, API CALLS & FIREBASE QUOTAS */}
      {activeTab === 'monitoring' && (
        <div className="space-y-6">
          <ManagerMonitoringSection refreshSignal={usageRefreshSignal} />
        </div>
      )}

      {/* TAB 3: GLOBAL CONFIG, OVERVIEW & APK RELEASE WORKFLOW */}
      {activeTab === 'settings' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
            {/* Global App Config Form */}
            <form
              onSubmit={(e) => void handleSaveGlobalConfig(e)}
              className="lg:col-span-7 rounded-2xl border border-white/10 bg-[#121826] p-5 sm:p-6 space-y-4"
            >
              <div className="flex items-center gap-2">
                <Settings2 className="h-5 w-5 text-[#8CA4FF]" />
                <h2 className="text-base sm:text-lg font-semibold text-[#EDF1FA]">
                  Configurazione Globale & Permessi Utente
                </h2>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-[#9BAAC4] mb-1">Nome pubblico NOVA</label>
                  <input
                    type="text"
                    required
                    value={cfgName}
                    onChange={(e) => setCfgName(e.target.value)}
                    className="min-h-[42px] w-full rounded-xl border border-white/12 bg-[#0E1420] px-3 text-sm text-[#EDF1FA] focus:border-[#4F6DF5] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#9BAAC4] mb-1">Voce predefinita</label>
                  <select
                    value={cfgVoice}
                    onChange={(e) => setCfgVoice(e.target.value as VoiceName)}
                    className="min-h-[42px] w-full rounded-xl border border-white/12 bg-[#0E1420] px-3 text-sm text-[#EDF1FA] focus:border-[#4F6DF5] focus:outline-none"
                  >
                    <option value="Kore">Kore (Calda)</option>
                    <option value="Zephyr">Zephyr (Naturale)</option>
                    <option value="Puck">Puck (Brillante)</option>
                    <option value="Charon">Charon (Profonda)</option>
                    <option value="Fenrir">Fenrir (Decisa)</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs text-[#9BAAC4] mb-1">
                  Personalità e stile assistente per gli utenti
                </label>
                <textarea
                  rows={3}
                  value={cfgPersonality}
                  onChange={(e) => setCfgPersonality(e.target.value)}
                  className="w-full rounded-xl border border-white/12 bg-[#0E1420] p-3 text-sm text-[#EDF1FA] focus:border-[#4F6DF5] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs text-[#9BAAC4] mb-1">
                  Avviso globale nella schermata di accesso (opzionale)
                </label>
                <input
                  type="text"
                  value={cfgMaintenanceNotice}
                  onChange={(e) => setCfgMaintenanceNotice(e.target.value)}
                  placeholder="Es. Nuova versione disponibile nella sezione AGGIORNAMENTO"
                  className="min-h-[42px] w-full rounded-xl border border-white/12 bg-[#0E1420] px-3 text-xs text-[#EDF1FA] focus:border-[#4F6DF5] focus:outline-none"
                />
              </div>

              <div className="space-y-2.5 pt-1">
                <label className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#0E1420] px-4 py-3 cursor-pointer">
                  <div>
                    <p className="text-xs font-semibold text-[#EDF1FA]">
                      Consenti registrazione pubblica nuovi Utenti
                    </p>
                    <p className="text-[11px] text-[#9BAAC4]">
                      Ogni nuova registrazione crea sempre un account con ruolo Utente limitato.
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={cfgAllowSignup}
                    onChange={(e) => setCfgAllowSignup(e.target.checked)}
                    className="h-4 w-4 accent-[#4F6DF5]"
                  />
                </label>

                <label className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#0E1420] px-4 py-3 cursor-pointer">
                  <div>
                    <p className="text-xs font-semibold text-[#EDF1FA]">
                      Utenti possono aprire anteprima Crea App (sola lettura)
                    </p>
                    <p className="text-[11px] text-[#9BAAC4]">
                      Se attivo, gli utenti possono testare le app sandbox senza modificare codice o progetti.
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={cfgUserBuilderPreview}
                    onChange={(e) => setCfgUserBuilderPreview(e.target.checked)}
                    className="h-4 w-4 accent-[#4F6DF5]"
                  />
                </label>
              </div>

              <button
                type="submit"
                disabled={savingConfig}
                className="min-h-[44px] inline-flex items-center gap-2 rounded-xl bg-[#4F6DF5] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#5F7BFF] disabled:opacity-60 cursor-pointer"
              >
                {savingConfig ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
                <span>Salva configurazione globale</span>
              </button>
            </form>

            {/* Server Overview Card */}
            <section className="lg:col-span-5 rounded-2xl border border-white/10 bg-[#121826] p-5 sm:p-6 space-y-4">
              <h2 className="text-base font-semibold text-[#EDF1FA]">
                Stato Server & Integrazioni
              </h2>
              <div className="space-y-2.5 text-xs">
                <div className="flex justify-between gap-2 rounded-xl border border-white/8 bg-[#0E1420] px-3.5 py-2.5">
                  <span className="text-[#9BAAC4]">Versione NOVA</span>
                  <span className="font-mono text-[#EDF1FA]">{overview?.appVersion || '...'}</span>
                </div>
                <div className="flex justify-between gap-2 rounded-xl border border-white/8 bg-[#0E1420] px-3.5 py-2.5">
                  <span className="text-[#9BAAC4]">Firebase Project</span>
                  <span className="font-mono text-[#EDF1FA]">{overview?.firebaseProjectId || FIREBASE_PROJECT_ID}</span>
                </div>
                <div className="flex justify-between gap-2 rounded-xl border border-white/8 bg-[#0E1420] px-3.5 py-2.5">
                  <span className="text-[#9BAAC4]">GitHub APK Repo</span>
                  <span className="font-mono text-[#CBD5E1] truncate max-w-[180px]">
                    {overview?.configuredGithubRepo || 'Non impostato'}
                  </span>
                </div>
                <div className="flex justify-between gap-2 rounded-xl border border-white/8 bg-[#0E1420] px-3.5 py-2.5">
                  <span className="text-[#9BAAC4]">Origine verifica ruolo</span>
                  <span className="font-mono text-[#8CA4FF]">{roleSource || 'owner_bootstrap'}</span>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setActiveTab('updates')}
                className="w-full min-h-[40px] inline-flex items-center justify-center gap-2 rounded-xl border border-emerald-500/35 bg-emerald-500/15 px-4 py-2 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25 cursor-pointer"
              >
                <UploadCloud className="h-4 w-4" />
                <span>Apri Centro Aggiornamenti & GitHub</span>
              </button>
            </section>
          </div>
        </div>
      )}

      {/* TAB: PERMANENT UPDATES & GITHUB SYNC */}
      {activeTab === 'updates' && (
        <div className="space-y-6">
          <ManagerUpdatePanel
            managerEmail={currentUser.email}
            managerUid={currentUser.uid}
            githubSessionToken={githubSessionToken}
            onApprovedReleasePublished={onApprovedReleasePublished}
          />

          <GithubNovaConnector
            onSessionTokenChange={setGithubSessionToken}
            onRepoLinked={(repoFullName) => {
              setFeedback({
                type: 'ok',
                text: `Repository GitHub collegato: ${repoFullName}.`,
              });
              void loadDirectoryAndOverview();
            }}
          />
        </div>
      )}

      {/* TAB 3: TEST MODE & VERIFICATION */}
      {activeTab === 'test_mode' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
          <section className="rounded-2xl border border-white/10 bg-[#121826] p-5 sm:p-6 space-y-4">
            <div className="flex items-center gap-2.5">
              <FlaskConical className="h-5 w-5 text-amber-300" />
              <h2 className="text-lg font-semibold text-[#EDF1FA]">
                Modalità Test Accessi Separati
              </h2>
            </div>
            <p className="text-xs leading-relaxed text-[#9BAAC4]">
              Per verificare dal vivo la separazione tra modalità Manager e modalità Utente, puoi creare o usare un account con ruolo <strong>UTENTE</strong> nella scheda «Gestione Account», quindi disconnetterti qui sotto ed effettuare l’accesso con quell’account.
            </p>

            <div className="rounded-xl border border-white/10 bg-[#0E1420] p-4 space-y-2 text-xs">
              <p className="font-semibold text-[#EDF1FA]">Come eseguire il test:</p>
              <ol className="list-decimal list-inside space-y-1.5 text-[#CBD5E1]">
                <li>Crea un account secondario con ruolo <strong>UTENTE</strong> nella scheda Gestione Account.</li>
                <li>Premi <strong>Esci per testare con Account Utente</strong> qui sotto.</li>
                <li>Accedi con le credenziali del nuovo account Utente (verifica prima l’email se richiesto).</li>
                <li>Controlla che menu Manager, Codice sorgente, Impostazioni globali e chiamate API admin risultino assenti e bloccate.</li>
                <li>Esegui nuovamente il logout dall’header e rientra con il tuo account Manager.</li>
              </ol>
            </div>

            <button
              type="button"
              onClick={() => void onSignOutForTest()}
              className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 py-2.5 text-sm font-semibold text-slate-950 hover:bg-amber-400 cursor-pointer"
            >
              <LogOut className="h-4 w-4" />
              <span>Esci per testare con Account Utente</span>
            </button>
          </section>

          <section className="rounded-2xl border border-white/10 bg-[#121826] p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldAlert className="h-5 w-5 text-[#8CA4FF]" />
                <h2 className="text-base font-semibold text-[#EDF1FA]">
                  Diagnostica Sicurezza API & Ruoli
                </h2>
              </div>
              <button
                type="button"
                disabled={testRunning}
                onClick={() => void handleRunPermissionSelfCheck()}
                className="min-h-[36px] inline-flex items-center gap-1.5 rounded-lg border border-white/12 bg-[#161E31] px-3 py-1.5 text-xs font-medium text-[#EDF1FA] hover:bg-[#1E2942] cursor-pointer"
              >
                {testRunning ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" />
                )}
                <span>Verifica permessi ora</span>
              </button>
            </div>

            {testResult ? (
              <div className="space-y-2 text-xs">
                <div className="flex justify-between rounded-xl border border-white/8 bg-[#0E1420] px-3.5 py-2.5">
                  <span className="text-[#9BAAC4]">GET /api/auth/me</span>
                  <span className={testResult.meOk ? 'text-emerald-300 font-semibold' : 'text-rose-300'}>
                    {testResult.meOk ? `OK (${testResult.meRole})` : 'Bloccato'}
                  </span>
                </div>
                <div className="flex justify-between rounded-xl border border-white/8 bg-[#0E1420] px-3.5 py-2.5">
                  <span className="text-[#9BAAC4]">GET /api/admin/overview</span>
                  <span className={testResult.adminOk ? 'text-emerald-300 font-semibold' : 'text-rose-300'}>
                    {testResult.adminOk ? 'Autorizzato (MANAGER)' : 'Negato'}
                  </span>
                </div>
                <div className="flex justify-between rounded-xl border border-white/8 bg-[#0E1420] px-3.5 py-2.5">
                  <span className="text-[#9BAAC4]">GET /api/app-config</span>
                  <span className={testResult.configOk ? 'text-emerald-300 font-semibold' : 'text-rose-300'}>
                    {testResult.configOk ? 'Attivo' : 'Errore'}
                  </span>
                </div>
                <p className="text-[11px] text-[#7D8DA8]">
                  Ultimo controllo eseguito alle {testResult.checkedAt}
                </p>
              </div>
            ) : (
              <p className="rounded-xl border border-white/8 bg-[#0E1420] p-4 text-xs text-[#9BAAC4]">
                Premi «Verifica permessi ora» per interrogare gli endpoint protetti del server con il token della sessione attiva.
              </p>
            )}
          </section>
        </div>
      )}
    </div>
  );
};
