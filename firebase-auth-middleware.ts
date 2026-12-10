import type { Express, NextFunction, Request, Response } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getApp, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import {
  normalizeGithubRepoSlug,
  resolveConfiguredGithubRepoFromEnv,
} from './github-repo-config.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export type NovaRole = 'MANAGER' | 'USER';
export type NovaAccountStatus = 'active' | 'disabled';
export type NovaRoleSource =
  | 'custom_claim'
  | 'owner_bootstrap'
  | 'firestore_admin'
  | 'directory'
  | 'anonymous_guest'
  | 'default_user';

export interface VerifiedNovaUser {
  uid: string;
  email: string | null;
  displayName: string | null;
  emailVerified: boolean;
  isAnonymous: boolean;
  role: NovaRole;
  roleSource: NovaRoleSource;
  accountStatus: NovaAccountStatus;
  claims: Record<string, unknown>;
}

export interface StoredUserAccountRecord {
  uid: string;
  email: string;
  displayName: string;
  role: NovaRole;
  status: NovaAccountStatus;
  emailVerified: boolean;
  notes?: string;
  createdByUid: string;
  createdAt: string;
  updatedAt: string;
  lastLoginAt?: string;
}

export interface GlobalNovaConfigRecord {
  identityName: string;
  personality: string;
  voiceName: 'Kore' | 'Zephyr' | 'Puck' | 'Charon' | 'Fenrir';
  allowPublicSignup: boolean;
  userCanUseCodePreview: boolean;
  userCanUseBuilderPreview: boolean;
  maintenanceNotice: string;
  updatedByUid: string;
  updatedAt: string;
}

const DEFAULT_GLOBAL_CONFIG: GlobalNovaConfigRecord = {
  identityName: 'NOVA',
  personality: 'Curiosa, intelligente, collaborativa.',
  voiceName: 'Kore',
  allowPublicSignup: true,
  userCanUseCodePreview: false,
  userCanUseBuilderPreview: true,
  maintenanceNotice: '',
  updatedByUid: 'system',
  updatedAt: new Date(0).toISOString(),
};

declare global {
  namespace Express {
    interface Request {
      novaAuth?: VerifiedNovaUser;
    }
  }
}

interface FirebaseAppletConfig {
  projectId?: string;
  firestoreDatabaseId?: string;
}

let cachedAdminApp: App | null = null;

export function getPrimaryOwnerEmail(): string {
  return (process.env.NOVA_OWNER_EMAIL || 'darksilv3r.marvel@gmail.com').trim().toLowerCase();
}

export function readFirebaseProjectConfig(rootDir = __dirname): FirebaseAppletConfig {
  const configPath = path.resolve(rootDir, 'firebase-applet-config.json');
  if (!fs.existsSync(configPath)) {
    throw new Error('File firebase-applet-config.json mancante sul server.');
  }
  const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8')) as FirebaseAppletConfig;
  const projectId = (parsed.projectId || '').trim();
  if (!projectId || projectId === 'remixed-project-id') {
    throw new Error('Firebase projectId non configurato in firebase-applet-config.json.');
  }
  return parsed;
}

export function getFirebaseAdminApp(rootDir = __dirname): App {
  if (cachedAdminApp) return cachedAdminApp;
  const { projectId } = readFirebaseProjectConfig(rootDir);
  cachedAdminApp = getApps().length ? getApp() : initializeApp({ projectId });
  return cachedAdminApp;
}

export function resolveRoleFromClaims(
  claims: Record<string, unknown> | undefined | null,
  email?: string | null,
  emailVerified?: boolean
): NovaRole {
  return resolveRoleAndSource(claims, email, emailVerified).role;
}

export function resolveRoleAndSource(
  claims: Record<string, unknown> | undefined | null,
  email?: string | null,
  emailVerified?: boolean
): { role: NovaRole; roleSource: NovaRoleSource } {
  if (claims) {
    if (
      claims.role === 'MANAGER' ||
      claims.novaRole === 'MANAGER' ||
      claims.manager === true
    ) {
      return { role: 'MANAGER', roleSource: 'custom_claim' };
    }
    if (claims.role === 'USER') {
      return { role: 'USER', roleSource: 'custom_claim' };
    }
  }

  const configuredOwnerEmail = getPrimaryOwnerEmail();
  if (
    configuredOwnerEmail &&
    emailVerified === true &&
    typeof email === 'string' &&
    email.trim().toLowerCase() === configuredOwnerEmail
  ) {
    return { role: 'MANAGER', roleSource: 'owner_bootstrap' };
  }

  return { role: 'USER', roleSource: 'default_user' };
}

export class AccountDirectoryStore {
  private readonly dirPath: string;
  private readonly usersFilePath: string;
  private readonly configFilePath: string;
  private users: Record<string, StoredUserAccountRecord>;
  private config: GlobalNovaConfigRecord;

  constructor(rootDir = __dirname, storeDirOverride?: string) {
    this.dirPath = storeDirOverride || path.resolve(rootDir, '.nova-server-data');
    this.usersFilePath = path.join(this.dirPath, 'user-directory.json');
    this.configFilePath = path.join(this.dirPath, 'app-config.json');
    this.users = this.loadUsers();
    this.config = this.loadConfig();
  }

  private loadUsers(): Record<string, StoredUserAccountRecord> {
    try {
      if (!fs.existsSync(this.usersFilePath)) return {};
      const parsed = JSON.parse(fs.readFileSync(this.usersFilePath, 'utf8')) as {
        users?: Record<string, StoredUserAccountRecord>;
      };
      return parsed?.users && typeof parsed.users === 'object' ? parsed.users : {};
    } catch {
      return {};
    }
  }

  private persistUsers(): void {
    fs.mkdirSync(this.dirPath, { recursive: true });
    const tmp = `${this.usersFilePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ users: this.users }, null, 2), 'utf8');
    fs.renameSync(tmp, this.usersFilePath);
  }

  private loadConfig(): GlobalNovaConfigRecord {
    try {
      if (!fs.existsSync(this.configFilePath)) return { ...DEFAULT_GLOBAL_CONFIG };
      const parsed = JSON.parse(fs.readFileSync(this.configFilePath, 'utf8')) as Partial<GlobalNovaConfigRecord>;
      return {
        ...DEFAULT_GLOBAL_CONFIG,
        ...parsed,
      };
    } catch {
      return { ...DEFAULT_GLOBAL_CONFIG };
    }
  }

  private persistConfig(): void {
    fs.mkdirSync(this.dirPath, { recursive: true });
    const tmp = `${this.configFilePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.config, null, 2), 'utf8');
    fs.renameSync(tmp, this.configFilePath);
  }

  getUser(uid: string): StoredUserAccountRecord | null {
    return this.users[uid] || null;
  }

  findUserByEmail(email: string): StoredUserAccountRecord | null {
    const target = email.trim().toLowerCase();
    if (!target) return null;
    for (const u of Object.values(this.users)) {
      if (u.email.trim().toLowerCase() === target) {
        return u;
      }
    }
    return null;
  }

  listUsers(): StoredUserAccountRecord[] {
    return Object.values(this.users).sort((a, b) =>
      (b.lastLoginAt || b.updatedAt).localeCompare(a.lastLoginAt || a.updatedAt)
    );
  }

  syncAuthenticatedSession(user: VerifiedNovaUser): StoredUserAccountRecord {
    const now = new Date().toISOString();
    const existing = this.users[user.uid];
    const next: StoredUserAccountRecord = {
      uid: user.uid,
      email: (user.email || existing?.email || 'utente@nova.local').trim().slice(0, 320),
      displayName: (user.displayName || existing?.displayName || '').trim().slice(0, 120),
      role: existing?.role === 'MANAGER' || user.role === 'MANAGER' ? 'MANAGER' : 'USER',
      status: existing?.status || user.accountStatus || 'active',
      emailVerified: Boolean(user.emailVerified),
      ...(existing?.notes ? { notes: existing.notes } : {}),
      createdByUid: existing?.createdByUid || user.uid,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
      lastLoginAt: now,
    };
    this.users[user.uid] = next;
    this.persistUsers();
    return next;
  }

  upsertManagedAccount(input: {
    uid: string;
    email: string;
    displayName?: string;
    role: NovaRole;
    status: NovaAccountStatus;
    emailVerified?: boolean;
    notes?: string;
    createdByUid: string;
  }): StoredUserAccountRecord {
    const now = new Date().toISOString();
    const existing = this.users[input.uid];
    const next: StoredUserAccountRecord = {
      uid: input.uid.trim(),
      email: input.email.trim().slice(0, 320),
      displayName: (input.displayName ?? existing?.displayName ?? '').trim().slice(0, 120),
      role: input.role,
      status: input.status,
      emailVerified: input.emailVerified ?? existing?.emailVerified ?? false,
      ...(input.notes !== undefined
        ? { notes: input.notes.trim().slice(0, 500) }
        : existing?.notes
          ? { notes: existing.notes }
          : {}),
      createdByUid: existing?.createdByUid || input.createdByUid,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
      ...(existing?.lastLoginAt ? { lastLoginAt: existing.lastLoginAt } : {}),
    };
    this.users[next.uid] = next;
    this.persistUsers();
    return next;
  }

  setUserRole(uid: string, role: NovaRole): StoredUserAccountRecord | null {
    const existing = this.users[uid];
    if (!existing) return null;
    existing.role = role;
    existing.updatedAt = new Date().toISOString();
    this.persistUsers();
    return existing;
  }

  setUserStatus(uid: string, status: NovaAccountStatus, notes?: string): StoredUserAccountRecord | null {
    const existing = this.users[uid];
    if (!existing) return null;
    existing.status = status;
    if (notes !== undefined) {
      existing.notes = notes.trim().slice(0, 500);
    }
    existing.updatedAt = new Date().toISOString();
    this.persistUsers();
    return existing;
  }

  getGlobalConfig(): GlobalNovaConfigRecord {
    return { ...this.config };
  }

  updateGlobalConfig(
    patch: Partial<Omit<GlobalNovaConfigRecord, 'updatedAt' | 'updatedByUid'>>,
    updatedByUid: string
  ): GlobalNovaConfigRecord {
    const validVoices = ['Kore', 'Zephyr', 'Puck', 'Charon', 'Fenrir'];
    this.config = {
      identityName:
        typeof patch.identityName === 'string' && patch.identityName.trim()
          ? patch.identityName.trim().slice(0, 80)
          : this.config.identityName,
      personality:
        typeof patch.personality === 'string'
          ? patch.personality.trim().slice(0, 1000)
          : this.config.personality,
      voiceName:
        patch.voiceName && validVoices.includes(patch.voiceName)
          ? patch.voiceName
          : this.config.voiceName,
      allowPublicSignup:
        typeof patch.allowPublicSignup === 'boolean'
          ? patch.allowPublicSignup
          : this.config.allowPublicSignup,
      userCanUseCodePreview:
        typeof patch.userCanUseCodePreview === 'boolean'
          ? patch.userCanUseCodePreview
          : this.config.userCanUseCodePreview,
      userCanUseBuilderPreview:
        typeof patch.userCanUseBuilderPreview === 'boolean'
          ? patch.userCanUseBuilderPreview
          : this.config.userCanUseBuilderPreview,
      maintenanceNotice:
        typeof patch.maintenanceNotice === 'string'
          ? patch.maintenanceNotice.trim().slice(0, 500)
          : this.config.maintenanceNotice,
      updatedByUid,
      updatedAt: new Date().toISOString(),
    };
    this.persistConfig();
    return { ...this.config };
  }
}

export type TokenVerifierFn = (idToken: string) => Promise<DecodedIdToken | {
  uid: string;
  email?: string;
  name?: string;
  email_verified?: boolean;
  [key: string]: unknown;
}>;

export type RoleAssignerFn = (uid: string, role: NovaRole) => Promise<void>;

export type UserLookupByEmailFn = (email: string) => Promise<{ uid: string; email?: string | null }>;

export interface AccountAuthorityRecord {
  isAdminDoc?: boolean;
  role?: NovaRole | null;
  status?: NovaAccountStatus | null;
}

export type AccountAuthorityResolverFn = (
  uid: string,
  idToken: string
) => Promise<AccountAuthorityRecord | null>;

export function extractBearerToken(authHeader?: string | string[]): string | null {
  const raw = Array.isArray(authHeader) ? authHeader[0] : authHeader;
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed.toLowerCase().startsWith('bearer ')) return null;
  const token = trimmed.slice(7).trim();
  return token.length > 0 ? token : null;
}

export async function verifyTokenWithAdminSdk(idToken: string): Promise<DecodedIdToken> {
  const app = getFirebaseAdminApp();
  return getAuth(app).verifyIdToken(idToken);
}

export async function assignRoleWithAdminSdk(uid: string, role: NovaRole): Promise<void> {
  const app = getFirebaseAdminApp();
  const auth = getAuth(app);
  const userRecord = await auth.getUser(uid);
  const currentClaims = (userRecord.customClaims || {}) as Record<string, unknown>;
  await auth.setCustomUserClaims(uid, {
    ...currentClaims,
    role,
  });
}

export async function lookupUserByEmailWithAdminSdk(
  email: string
): Promise<{ uid: string; email?: string | null }> {
  const app = getFirebaseAdminApp();
  const record = await getAuth(app).getUserByEmail(email);
  return { uid: record.uid, email: record.email };
}

interface FirestoreRestDoc {
  fields?: Record<string, { stringValue?: string; booleanValue?: boolean }>;
}

async function fetchFirestoreDocWithCallerToken(
  projectId: string,
  databaseId: string,
  docPath: string,
  idToken: string
): Promise<FirestoreRestDoc | null> {
  if (!idToken || idToken.split('.').length !== 3) {
    return null;
  }
  try {
    const cleanDb = databaseId || '(default)';
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      projectId
    )}/databases/${encodeURIComponent(cleanDb)}/documents/${docPath}`;
    const resp = await fetch(url, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${idToken}`,
      },
      signal: AbortSignal.timeout(3500),
    });
    if (!resp.ok) return null;
    return (await resp.json()) as FirestoreRestDoc;
  } catch {
    return null;
  }
}

export async function lookupFirestoreAuthorityWithCallerToken(
  uid: string,
  idToken: string,
  rootDir = __dirname
): Promise<AccountAuthorityRecord | null> {
  let cfg: FirebaseAppletConfig;
  try {
    cfg = readFirebaseProjectConfig(rootDir);
  } catch {
    return null;
  }
  const projectId = (cfg.projectId || '').trim();
  const databaseId = (cfg.firestoreDatabaseId || '(default)').trim();
  if (!projectId) return null;

  const [adminDoc, accountDoc] = await Promise.all([
    fetchFirestoreDocWithCallerToken(projectId, databaseId, `admins/${uid}`, idToken),
    fetchFirestoreDocWithCallerToken(projectId, databaseId, `userAccounts/${uid}`, idToken),
  ]);

  if (!adminDoc && !accountDoc) return null;

  const roleStr = accountDoc?.fields?.role?.stringValue;
  const statusStr = accountDoc?.fields?.status?.stringValue;

  return {
    isAdminDoc: Boolean(adminDoc),
    role: roleStr === 'MANAGER' ? 'MANAGER' : roleStr === 'USER' ? 'USER' : null,
    status: statusStr === 'disabled' ? 'disabled' : statusStr === 'active' ? 'active' : null,
  };
}

function timingSafeSecretEqual(provided: string, expected: string): boolean {
  const providedHash = crypto.createHash('sha256').update(provided, 'utf8').digest();
  const expectedHash = crypto.createHash('sha256').update(expected, 'utf8').digest();
  return crypto.timingSafeEqual(providedHash, expectedHash);
}

export interface AuthMiddlewareDeps {
  verifyIdToken?: TokenVerifierFn;
  assignRole?: RoleAssignerFn;
  lookupUserByEmail?: UserLookupByEmailFn;
  resolveAccountAuthority?: AccountAuthorityResolverFn;
  accountStore?: AccountDirectoryStore;
  disableFirestoreRestLookup?: boolean;
  onAuthenticatedActivity?: (uid: string) => void;
}

export function createAuthGuards(deps: AuthMiddlewareDeps = {}) {
  const verifyFn: TokenVerifierFn = deps.verifyIdToken ?? verifyTokenWithAdminSdk;
  const accountStore = deps.accountStore ?? new AccountDirectoryStore(__dirname);
  const authorityResolver: AccountAuthorityResolverFn =
    deps.resolveAccountAuthority ??
    ((uid, token) =>
      deps.disableFirestoreRestLookup
        ? Promise.resolve(null)
        : lookupFirestoreAuthorityWithCallerToken(uid, token, __dirname));

  const verifyIdTokenToUser = async (token: string): Promise<VerifiedNovaUser> => {
    const decoded = await verifyFn(token);
    const uid = typeof decoded?.uid === 'string' ? decoded.uid.trim() : '';
    if (!uid) {
      throw new Error('Token privo di UID valido.');
    }

    const claims = decoded as Record<string, unknown>;
    const firebaseClaim = claims.firebase as { sign_in_provider?: string } | undefined;
    const isAnonymous = firebaseClaim?.sign_in_provider === 'anonymous';
    const email = isAnonymous
      ? null
      : typeof decoded.email === 'string'
        ? decoded.email
        : null;
    const displayName = typeof decoded.name === 'string' ? decoded.name : null;
    const emailVerified = isAnonymous ? false : Boolean(decoded.email_verified);

    if (isAnonymous) {
      const dirRecord = accountStore.getUser(uid);
      const accountStatus: NovaAccountStatus =
        dirRecord?.status === 'disabled' ? 'disabled' : 'active';
      return {
        uid,
        email: null,
        displayName: displayName || 'Utente Prova',
        emailVerified: false,
        isAnonymous: true,
        role: 'USER',
        roleSource: 'anonymous_guest',
        accountStatus,
        claims,
      };
    }

    // 1. Claims & Owner bootstrap
    let { role, roleSource } = resolveRoleAndSource(claims, email, emailVerified);
    let accountStatus: NovaAccountStatus = 'active';

    // 2. Server-side directory check
    const dirRecord = accountStore.getUser(uid);
    if (dirRecord) {
      if (dirRecord.status === 'disabled') {
        accountStatus = 'disabled';
      }
      if (dirRecord.role === 'MANAGER' && role !== 'MANAGER' && emailVerified) {
        role = 'MANAGER';
        roleSource = 'directory';
      } else if (
        dirRecord.role === 'USER' &&
        roleSource !== 'owner_bootstrap' &&
        roleSource !== 'custom_claim'
      ) {
        role = 'USER';
        roleSource = 'directory';
      }
    }

    // 3. Authoritative Firestore REST check using caller's own verified ID token (no Admin IAM needed)
    if (emailVerified) {
      const firestoreAuth = await authorityResolver(uid, token);
      if (firestoreAuth) {
        if (firestoreAuth.status === 'disabled') {
          accountStatus = 'disabled';
        }
        if (firestoreAuth.isAdminDoc && role !== 'MANAGER') {
          role = 'MANAGER';
          roleSource = 'firestore_admin';
        } else if (
          firestoreAuth.role === 'USER' &&
          !firestoreAuth.isAdminDoc &&
          roleSource !== 'owner_bootstrap' &&
          roleSource !== 'custom_claim'
        ) {
          role = 'USER';
          roleSource = 'directory';
        }
      }
    }

    // Primary owner safeguard: cannot remain locked out
    const ownerEmail = getPrimaryOwnerEmail();
    if (
      ownerEmail &&
      emailVerified &&
      email &&
      email.trim().toLowerCase() === ownerEmail
    ) {
      role = 'MANAGER';
      roleSource = 'owner_bootstrap';
      accountStatus = 'active';
    }

    return {
      uid,
      email,
      displayName,
      emailVerified,
      isAnonymous: false,
      role,
      roleSource,
      accountStatus,
      claims,
    };
  };

  const requireAuth = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const token = extractBearerToken(req.headers.authorization);
    if (!token) {
      res.status(401).json({
        error: 'Autenticazione richiesta: accedi con Email/Password o Google per continuare.',
        code: 'UNAUTHENTICATED',
      });
      return;
    }

    try {
      const verified = await verifyIdTokenToUser(token);
      if (verified.accountStatus === 'disabled') {
        res.status(403).json({
          error: 'Questo account è stato disattivato da un Manager NOVA.',
          code: 'ACCOUNT_DISABLED',
          accountStatus: 'disabled',
        });
        return;
      }
      req.novaAuth = verified;
      try {
        deps.onAuthenticatedActivity?.(verified.uid);
      } catch {
        // non-fatal analytics tracking error
      }
      next();
    } catch {
      res.status(401).json({
        error: 'Sessione Firebase non valida o scaduta. Esegui nuovamente l’accesso.',
        code: 'INVALID_TOKEN',
      });
    }
  };

  const requireManager = (req: Request, res: Response, next: NextFunction): void => {
    if (!req.novaAuth) {
      res.status(401).json({
        error: 'Autenticazione richiesta.',
        code: 'UNAUTHENTICATED',
      });
      return;
    }
    if (req.novaAuth.accountStatus === 'disabled') {
      res.status(403).json({
        error: 'Account disattivato.',
        code: 'ACCOUNT_DISABLED',
      });
      return;
    }
    if (req.novaAuth.isAnonymous || req.novaAuth.role !== 'MANAGER') {
      res.status(403).json({
        error: 'Accesso negato: questa operazione richiede il ruolo MANAGER.',
        code: 'FORBIDDEN',
      });
      return;
    }
    next();
  };

  return {
    requireAuth,
    requireManager,
    verifyIdTokenToUser,
    accountStore,
  };
}

export function formatAdminSdkIamError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  const lower = raw.toLowerCase();
  if (
    lower.includes('permission_denied') ||
    lower.includes('insufficient permission') ||
    lower.includes('auth/insufficient-permission') ||
    lower.includes('caller does not have permission') ||
    lower.includes('403')
  ) {
    return {
      status: 403,
      message:
        'Permessi IAM Firebase Auth non ancora attivi sul service account del server (richiesto roles/firebaseauth.admin per gestire i Custom Claims).',
    };
  }
  if (lower.includes('user-not-found') || lower.includes('no user record')) {
    return {
      status: 404,
      message: 'Utente Firebase non trovato.',
    };
  }
  return {
    status: 500,
    message: raw || 'Errore durante l’operazione amministrativa Firebase.',
  };
}

export function registerAuthAndAdminRoutes(
  app: Express,
  rootDir: string,
  guards: ReturnType<typeof createAuthGuards>,
  deps: AuthMiddlewareDeps = {}
): void {
  const assignRoleFn: RoleAssignerFn = deps.assignRole ?? assignRoleWithAdminSdk;
  const lookupByEmailFn: UserLookupByEmailFn =
    deps.lookupUserByEmail ?? lookupUserByEmailWithAdminSdk;
  const store = guards.accountStore;
  const ownerEmail = getPrimaryOwnerEmail();

  // Public signup policy & maintenance notice (contains NO PII or secrets)
  app.get('/api/public/signup-policy', (_req: Request, res: Response) => {
    const cfg = store.getGlobalConfig();
    res.json({
      allowPublicSignup: cfg.allowPublicSignup,
      maintenanceNotice: cfg.maintenanceNotice || null,
    });
  });

  // Authenticated user profile & server-verified role
  app.get('/api/auth/me', guards.requireAuth, (req: Request, res: Response) => {
    const user = req.novaAuth!;
    res.json({
      uid: user.uid,
      email: user.email,
      displayName: user.displayName,
      emailVerified: user.emailVerified,
      isAnonymous: Boolean(user.isAnonymous),
      role: user.role,
      roleSource: user.roleSource,
      accountStatus: user.accountStatus,
    });
  });

  // Authenticated user session sync (strictly preserves server-enforced role & status; never accepts client role/status)
  app.post('/api/auth/session-sync', guards.requireAuth, (req: Request, res: Response) => {
    const user = req.novaAuth!;
    if (user.isAnonymous) {
      res.json({
        ok: true,
        isAnonymous: true,
        account: {
          uid: user.uid,
          email: '',
          displayName: user.displayName || 'Utente Prova',
          role: 'USER',
          status: user.accountStatus,
          emailVerified: false,
          isAnonymous: true,
        },
      });
      return;
    }
    const providedDisplayName =
      typeof req.body?.displayName === 'string' ? req.body.displayName.trim().slice(0, 120) : undefined;
    const record = store.syncAuthenticatedSession({
      ...user,
      displayName: providedDisplayName || user.displayName,
    });
    res.json({
      ok: true,
      account: {
        uid: record.uid,
        email: record.email,
        displayName: record.displayName,
        role: user.role,
        status: user.accountStatus,
        emailVerified: record.emailVerified,
      },
    });
  });

  // Global Manager-controlled NOVA config readable by verified active users
  app.get('/api/app-config', guards.requireAuth, (_req: Request, res: Response) => {
    res.json({
      ok: true,
      config: store.getGlobalConfig(),
    });
  });

  // Secure owner bootstrap: ONLY succeeds when server env NOVA_OWNER_BOOTSTRAP_SECRET matches
  // (and NOVA_OWNER_EMAIL matches if configured). Normal or anonymous users can never self-promote.
  app.post('/api/auth/bootstrap-manager', guards.requireAuth, async (req: Request, res: Response) => {
    const user = req.novaAuth!;
    if (user.isAnonymous) {
      res.status(403).json({
        error: 'Gli utenti anonimi Utente Prova non possono ottenere privilegi Manager.',
        code: 'ANONYMOUS_FORBIDDEN',
      });
      return;
    }
    if (user.role === 'MANAGER') {
      res.json({
        ok: true,
        uid: user.uid,
        role: 'MANAGER',
        alreadyManager: true,
        message: 'Account già dotato del ruolo MANAGER.',
      });
      return;
    }

    const expectedSecret = (process.env.NOVA_OWNER_BOOTSTRAP_SECRET || '').trim();
    if (!expectedSecret) {
      res.status(403).json({
        error:
          'Bootstrap del proprietario disabilitato: configura NOVA_OWNER_BOOTSTRAP_SECRET nei Secrets del server oppure assegna il ruolo tramite lo script amministrativo.',
        code: 'BOOTSTRAP_DISABLED',
      });
      return;
    }

    const providedSecret =
      typeof req.body?.bootstrapSecret === 'string' ? req.body.bootstrapSecret.trim() : '';
    if (!providedSecret || !timingSafeSecretEqual(providedSecret, expectedSecret)) {
      res.status(403).json({
        error: 'Codice di bootstrap proprietario non valido.',
        code: 'FORBIDDEN',
      });
      return;
    }

    const expectedOwnerEmail = (process.env.NOVA_OWNER_EMAIL || '').trim().toLowerCase();
    if (expectedOwnerEmail) {
      if (!user.emailVerified || (user.email || '').toLowerCase() !== expectedOwnerEmail) {
        res.status(403).json({
          error: 'Questo account non corrisponde all’email proprietaria verificata configurata sul server.',
          code: 'OWNER_EMAIL_MISMATCH',
        });
        return;
      }
    }

    try {
      store.upsertManagedAccount({
        uid: user.uid,
        email: user.email || '',
        displayName: user.displayName || '',
        role: 'MANAGER',
        status: 'active',
        emailVerified: user.emailVerified,
        createdByUid: user.uid,
      });
      await assignRoleFn(user.uid, 'MANAGER');
      res.json({
        ok: true,
        uid: user.uid,
        role: 'MANAGER',
        alreadyManager: false,
        message:
          'Ruolo MANAGER assegnato nei Firebase Custom Claims. Aggiorna il token client (getIdToken(true)) per attivarlo.',
      });
    } catch (err) {
      const formatted = formatAdminSdkIamError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // MANAGER-ONLY: NOVA administration & version overview
  app.get(
    '/api/admin/overview',
    guards.requireAuth,
    guards.requireManager,
    (req: Request, res: Response) => {
      const pkgPath = path.resolve(rootDir, 'package.json');
      let appVersion = '0.0.0';
      if (fs.existsSync(pkgPath)) {
        try {
          const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version?: string };
          if (pkg.version) appVersion = pkg.version;
        } catch {
          // ignore malformed package.json
        }
      }

      const firebaseCfg = readFirebaseProjectConfig(rootDir);
      const users = store.listUsers();
      res.json({
        ok: true,
        managerUid: req.novaAuth!.uid,
        managerEmail: req.novaAuth!.email,
        role: req.novaAuth!.role,
        firebaseProjectId: firebaseCfg.projectId,
        appVersion,
        configuredGithubRepo:
          (process.env.ANDROID_GITHUB_REPO || process.env.VITE_GITHUB_REPO || '').trim() || null,
        hasGithubOAuthConfigured: Boolean(
          (process.env.GITHUB_CLIENT_ID || '').trim() &&
            (process.env.GITHUB_CLIENT_SECRET || '').trim()
        ),
        hasBootstrapSecretConfigured: Boolean(
          (process.env.NOVA_OWNER_BOOTSTRAP_SECRET || '').trim()
        ),
        accountsStats: {
          total: users.length,
          managers: users.filter((u) => u.role === 'MANAGER').length,
          users: users.filter((u) => u.role === 'USER').length,
          disabled: users.filter((u) => u.status === 'disabled').length,
        },
        globalConfig: store.getGlobalConfig(),
      });
    }
  );

  // MANAGER-ONLY: Update global NOVA configuration
  app.post(
    '/api/admin/config',
    guards.requireAuth,
    guards.requireManager,
    (req: Request, res: Response) => {
      const body = (req.body || {}) as Partial<GlobalNovaConfigRecord>;
      const updated = store.updateGlobalConfig(body, req.novaAuth!.uid);
      res.json({
        ok: true,
        config: updated,
      });
    }
  );

  // MANAGER-ONLY: List server-known user accounts
  app.get(
    '/api/admin/users',
    guards.requireAuth,
    guards.requireManager,
    (_req: Request, res: Response) => {
      const users = store.listUsers();
      res.json({
        ok: true,
        users,
      });
    }
  );

  // MANAGER-ONLY: Register or sync a managed account created via Manager Dashboard
  app.post(
    '/api/admin/users/register-created',
    guards.requireAuth,
    guards.requireManager,
    async (req: Request, res: Response) => {
      const uid = typeof req.body?.uid === 'string' ? req.body.uid.trim() : '';
      const email = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
      const displayName =
        typeof req.body?.displayName === 'string' ? req.body.displayName.trim() : '';
      const role: NovaRole = req.body?.role === 'MANAGER' ? 'MANAGER' : 'USER';
      const notes = typeof req.body?.notes === 'string' ? req.body.notes.trim() : undefined;

      if (!uid || !/^[a-zA-Z0-9_-]{1,128}$/.test(uid) || !email) {
        res.status(400).json({ error: 'UID ed email utente validi sono obbligatori.' });
        return;
      }

      const record = store.upsertManagedAccount({
        uid,
        email,
        displayName,
        role,
        status: 'active',
        emailVerified: Boolean(req.body?.emailVerified),
        notes,
        createdByUid: req.novaAuth!.uid,
      });

      let customClaimsSynced = false;
      try {
        await assignRoleFn(uid, role);
        customClaimsSynced = true;
      } catch {
        // Starter tier projects synchronize roles via Firestore (/admins + /userAccounts)
      }

      res.json({
        ok: true,
        account: record,
        customClaimsSynced,
      });
    }
  );

  // MANAGER-ONLY: Assign or revoke MANAGER / USER role (updates server directory + optional Custom Claims)
  app.post(
    '/api/admin/users/role',
    guards.requireAuth,
    guards.requireManager,
    async (req: Request, res: Response) => {
      const rawRole = req.body?.role;
      if (rawRole !== 'MANAGER' && rawRole !== 'USER') {
        res.status(400).json({ error: 'Ruolo non valido. Valori consentiti: MANAGER o USER.' });
        return;
      }

      const rawUid = typeof req.body?.uid === 'string' ? req.body.uid.trim() : '';
      const rawEmail = typeof req.body?.email === 'string' ? req.body.email.trim() : '';
      const targetRecord =
        (rawUid ? store.getUser(rawUid) : null) ||
        (rawEmail ? store.findUserByEmail(rawEmail) : null);

      const targetUid = rawUid || targetRecord?.uid || '';
      const targetEmail = (rawEmail || targetRecord?.email || '').toLowerCase();

      if (!targetUid) {
        res.status(400).json({ error: 'Specifica uid oppure email dell’account destinatario.' });
        return;
      }

      if (targetEmail && targetEmail === ownerEmail && rawRole !== 'MANAGER') {
        res.status(403).json({
          error: 'Impossibile revocare il ruolo Manager dell’account proprietario principale.',
        });
        return;
      }

      if (targetUid === req.novaAuth!.uid && rawRole !== 'MANAGER') {
        res.status(403).json({
          error: 'Non puoi revocare il ruolo Manager dal tuo stesso account attivo.',
        });
        return;
      }

      const updated = store.upsertManagedAccount({
        uid: targetUid,
        email: targetEmail || targetRecord?.email || `${targetUid}@nova.local`,
        displayName: targetRecord?.displayName || '',
        role: rawRole,
        status: targetRecord?.status || 'active',
        emailVerified: targetRecord?.emailVerified ?? true,
        createdByUid: targetRecord?.createdByUid || req.novaAuth!.uid,
      });

      let customClaimsSynced = false;
      try {
        await assignRoleFn(targetUid, rawRole);
        customClaimsSynced = true;
      } catch {
        // Starter Tier safe fallback: Firestore /admins + server directory enforce access
      }

      res.json({
        ok: true,
        account: updated,
        assignedRole: rawRole,
        assignedBy: req.novaAuth!.uid,
        customClaimsSynced,
      });
    }
  );

  // MANAGER-ONLY: Enable / Disable target user account or update notes
  app.post(
    '/api/admin/users/status',
    guards.requireAuth,
    guards.requireManager,
    (req: Request, res: Response) => {
      const uid = typeof req.body?.uid === 'string' ? req.body.uid.trim() : '';
      const rawStatus = req.body?.status;
      if (!uid || (rawStatus !== 'active' && rawStatus !== 'disabled')) {
        res.status(400).json({ error: 'Specifica uid valido e stato (active oppure disabled).' });
        return;
      }

      const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
      const existing = store.getUser(uid);
      const effectiveEmail = (existing?.email || email).toLowerCase();

      if (effectiveEmail && effectiveEmail === ownerEmail && rawStatus === 'disabled') {
        res.status(403).json({
          error: 'Impossibile disattivare l’account proprietario principale.',
        });
        return;
      }
      if (uid === req.novaAuth!.uid && rawStatus === 'disabled') {
        res.status(403).json({
          error: 'Non puoi disattivare il tuo stesso account attualmente collegato.',
        });
        return;
      }

      const displayName =
        typeof req.body?.displayName === 'string' ? req.body.displayName : existing?.displayName;
      const notes = typeof req.body?.notes === 'string' ? req.body.notes : existing?.notes;

      const updated = store.upsertManagedAccount({
        uid,
        email: effectiveEmail || `${uid}@nova.local`,
        displayName,
        role: existing?.role || (req.body?.role === 'MANAGER' ? 'MANAGER' : 'USER'),
        status: rawStatus,
        emailVerified: existing?.emailVerified ?? true,
        notes,
        createdByUid: existing?.createdByUid || req.novaAuth!.uid,
      });

      res.json({
        ok: true,
        account: updated,
      });
    }
  );

  // MANAGER-ONLY: Assign MANAGER or USER Custom Claim to a target user (legacy & automated compatible)
  app.post(
    '/api/admin/roles/assign',
    guards.requireAuth,
    guards.requireManager,
    async (req: Request, res: Response) => {
      const rawRole = req.body?.role;
      if (rawRole !== 'MANAGER' && rawRole !== 'USER') {
        res.status(400).json({
          error: 'Ruolo non valido. Valori consentiti: MANAGER o USER.',
        });
        return;
      }

      const rawUid = typeof req.body?.uid === 'string' ? req.body.uid.trim() : '';
      const rawEmail = typeof req.body?.email === 'string' ? req.body.email.trim() : '';

      if (!rawUid && !rawEmail) {
        res.status(400).json({
          error: 'Specifica uid oppure email dell’utente destinatario.',
        });
        return;
      }

      if (rawEmail && rawEmail.toLowerCase() === ownerEmail && rawRole !== 'MANAGER') {
        res.status(403).json({
          error: 'Impossibile revocare il ruolo Manager del proprietario principale.',
        });
        return;
      }

      try {
        let targetUid = rawUid;
        if (!targetUid && rawEmail) {
          try {
            const lookedUp = await lookupByEmailFn(rawEmail);
            targetUid = lookedUp.uid;
          } catch (lookupErr) {
            const localByEmail = store.findUserByEmail(rawEmail);
            if (!localByEmail) {
              throw lookupErr;
            }
            targetUid = localByEmail.uid;
          }
        }

        if (targetUid === req.novaAuth!.uid && rawRole !== 'MANAGER') {
          res.status(403).json({
            error: 'Non puoi rimuovere il ruolo Manager dal tuo account corrente.',
          });
          return;
        }

        const existing = store.getUser(targetUid);
        store.upsertManagedAccount({
          uid: targetUid,
          email: rawEmail || existing?.email || `${targetUid}@nova.local`,
          displayName: existing?.displayName || '',
          role: rawRole,
          status: existing?.status || 'active',
          emailVerified: existing?.emailVerified ?? true,
          createdByUid: existing?.createdByUid || req.novaAuth!.uid,
        });

        let customClaimsSynced = false;
        try {
          await assignRoleFn(targetUid, rawRole);
          customClaimsSynced = true;
        } catch (claimErr) {
          const formatted = formatAdminSdkIamError(claimErr);
          if (formatted.status !== 403) {
            throw claimErr;
          }
        }

        res.json({
          ok: true,
          targetUid,
          assignedRole: rawRole,
          assignedBy: req.novaAuth!.uid,
          customClaimsSynced,
        });
      } catch (err) {
        const formatted = formatAdminSdkIamError(err);
        res.status(formatted.status).json({ error: formatted.message });
      }
    }
  );

  // MANAGER-ONLY: Release / update management trigger (GitHub Actions dispatch or version check)
  app.post(
    '/api/admin/releases/trigger',
    guards.requireAuth,
    guards.requireManager,
    async (req: Request, res: Response) => {
      const rawRepo = typeof req.body?.repo === 'string' ? req.body.repo.trim() : '';
      const repo =
        normalizeGithubRepoSlug(rawRepo) ||
        resolveConfiguredGithubRepoFromEnv(__dirname).repo;

      if (!repo || !/^[a-zA-Z0-9_.-]{1,100}\/[a-zA-Z0-9_.-]{1,100}$/.test(repo)) {
        res.status(400).json({
          error: 'Repository GitHub non valido o non configurato (formato richiesto: owner/repo).',
        });
        return;
      }

      const variant = req.body?.buildVariant === 'release' ? 'release' : 'debug';
      const createRelease = req.body?.createRelease !== false;
      const versionName =
        typeof req.body?.versionName === 'string' ? req.body.versionName.trim().slice(0, 40) : '';
      const ghToken = (
        process.env.GITHUB_RELEASE_TOKEN ||
        process.env.GITHUB_SYNC_TOKEN ||
        ''
      ).trim();

      if (!ghToken) {
        res.status(400).json({
          error:
            'GITHUB_RELEASE_TOKEN / GITHUB_SYNC_TOKEN non configurato sul server per avviare workflow remoti automaticamente.',
        });
        return;
      }

      try {
        const dispatchResp = await fetch(
          `https://api.github.com/repos/${repo}/actions/workflows/android-apk.yml/dispatches`,
          {
            method: 'POST',
            headers: {
              Accept: 'application/vnd.github+json',
              Authorization: `Bearer ${ghToken}`,
              'User-Agent': 'nova-ai-release-manager',
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              ref: 'main',
              inputs: {
                build_variant: variant,
                create_release: createRelease,
                version_name: versionName,
              },
            }),
            signal: AbortSignal.timeout(12000),
          }
        );

        if (!dispatchResp.ok) {
          res.status(dispatchResp.status).json({
            error: `GitHub Actions ha risposto con stato HTTP ${dispatchResp.status}.`,
          });
          return;
        }

        res.json({
          ok: true,
          repo,
          buildVariant: variant,
          createRelease,
          triggeredBy: req.novaAuth!.uid,
        });
      } catch (err) {
        res.status(502).json({
          error: err instanceof Error ? err.message : 'Impossibile contattare GitHub Actions.',
        });
      }
    }
  );
}
