import { initializeApp } from 'firebase/app';
import {
  browserLocalPersistence,
  browserPopupRedirectResolver,
  getAuth,
  GoogleAuthProvider,
  indexedDBLocalPersistence,
  initializeAuth,
  type Auth,
} from 'firebase/auth';
import { doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);

function createPersistentAuth(): Auth {
  if (typeof window === 'undefined') {
    return getAuth(app);
  }
  try {
    return initializeAuth(app, {
      persistence: [indexedDBLocalPersistence, browserLocalPersistence],
      popupRedirectResolver: browserPopupRedirectResolver,
    });
  } catch {
    return getAuth(app);
  }
}

export const auth = createPersistentAuth();
auth.languageCode = 'it';

export const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export { firebaseConfig };
export const FIREBASE_PROJECT_ID = firebaseConfig.projectId;
export const FIREBASE_DATABASE_ID = firebaseConfig.firestoreDatabaseId;
export const FIREBASE_AUTH_DOMAIN = firebaseConfig.authDomain;

export function getActiveAuthHostname(): string {
  if (typeof window === 'undefined') return 'app.nova.personal';
  return (window.location.hostname || 'app.nova.personal').trim();
}

export function getFirebaseAuthDiagnostics() {
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const hostname = getActiveAuthHostname();
  return {
    projectId: FIREBASE_PROJECT_ID,
    authDomain: FIREBASE_AUTH_DOMAIN,
    databaseId: FIREBASE_DATABASE_ID,
    origin,
    hostname,
    isLocalhostHost: hostname === 'localhost' || hostname === '127.0.0.1',
  };
}

export function extractFirebaseAuthErrorCode(error: unknown): string {
  if (error && typeof error === 'object' && 'code' in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === 'string' && code.trim()) {
      return code.trim();
    }
  }
  const msg = error instanceof Error ? error.message : String(error);
  const match = msg.match(/\((auth\/[a-z0-9-]+)\)/i) || msg.match(/(auth\/[a-z0-9-]+)/i);
  return match?.[1] || 'auth/unknown';
}

export function formatFirebaseAuthError(
  error: unknown,
  context: 'anonymous' | 'google' | 'email_signin' | 'email_register' | 'link_google' | 'link_email' | 'reset',
  nativePlatform = false
): { code: string; message: string } {
  const code = extractFirebaseAuthErrorCode(error);
  const { hostname, authDomain } = getFirebaseAuthDiagnostics();

  if (code === 'auth/operation-not-allowed' || code === 'auth/admin-restricted-operation') {
    if (context === 'anonymous') {
      return {
        code,
        message:
          'Autenticazione anonima non attiva in Firebase Console. Apri Firebase Console → Authentication → Sign-in method e attiva "Anonymous" (Anonimo). [Codice: ' +
          code +
          ']',
      };
    }
    return {
      code,
      message:
        'Provider di accesso disabilitato su Firebase Console (Authentication → Sign-in method). [Codice: ' +
        code +
        ']',
    };
  }

  if (code === 'auth/unauthorized-domain') {
    return {
      code,
      message: `Dominio attivo "${hostname}" non presente tra i domini autorizzati di Firebase Auth (${authDomain}). Aggiungi "${hostname}" in Firebase Console → Authentication → Settings → Authorized domains. [Codice: ${code}]`,
    };
  }

  if (code === 'auth/disallowed_useragent') {
    return {
      code,
      message:
        'Google OAuth blocca le WebView Android integrate. Usa "Entra come Utente Prova" oppure Email e Password su APK, o accedi dal browser HTTPS.',
    };
  }

  if (code === 'auth/network-request-failed') {
    return {
      code,
      message:
        'Connessione di rete assente o server Firebase Authentication non raggiungibile in questo momento.',
    };
  }

  if (code === 'auth/popup-closed-by-user') {
    return { code, message: 'Finestra di accesso chiusa prima del completamento.' };
  }

  if (code === 'auth/popup-blocked') {
    return {
      code,
      message: 'Popup bloccato dal browser: consenti i popup per completare l’operazione.',
    };
  }

  if (code === 'auth/credential-already-in-use' || code === 'auth/email-already-in-use') {
    if (context === 'link_google' || context === 'link_email') {
      return {
        code,
        message:
          'Questo account Google/Email è già registrato su Firebase con un altro profilo. I tuoi dati Utente Prova correnti non sono stati toccati: usa un’altra email oppure esporta i dati prima di cambiare account.',
      };
    }
    return {
      code,
      message: 'Questa email è già registrata: effettua l’accesso con Email e Password.',
    };
  }

  if (code === 'auth/provider-already-linked') {
    return {
      code,
      message: 'Questo metodo di accesso risulta già collegato al tuo account corrente.',
    };
  }

  if (
    code === 'auth/invalid-credential' ||
    code === 'auth/wrong-password' ||
    code === 'auth/user-not-found'
  ) {
    return {
      code,
      message: 'Credenziali non valide o account non trovato. Verifica email e password.',
    };
  }

  if (code === 'auth/weak-password') {
    return { code, message: 'Password troppo debole: utilizza almeno 6 caratteri.' };
  }

  if (code === 'auth/invalid-email') {
    return { code, message: 'Indirizzo email non valido.' };
  }

  if (code === 'auth/too-many-requests') {
    return {
      code,
      message: 'Troppi tentativi consecutivi: attendi qualche minuto prima di riprovare.',
    };
  }

  if (code === 'auth/requires-recent-login') {
    return {
      code,
      message: 'Sessione scaduta per questa operazione: riprova il collegamento dopo il refresh.',
    };
  }

  if (context === 'anonymous') {
    return {
      code,
      message: `Impossibile avviare la sessione anonima Utente Prova su "${hostname}". Verifica la rete o l’abilitazione di Anonymous Auth in Firebase Console. [Codice: ${code}]`,
    };
  }

  if (nativePlatform && (context === 'google' || context === 'link_google')) {
    return {
      code,
      message: `Accesso Google su dispositivo Android (${hostname}) non riuscito. Usa Email e Password oppure verifica Authorized domains in Firebase Console. [Codice: ${code}]`,
    };
  }

  return {
    code,
    message: `Operazione Firebase (${context}) non riuscita (${code}). Riprova tra qualche istante.`,
  };
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function testConnection(): Promise<void> {
  try {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.warn('Firebase Firestore client appears offline.');
    }
  }
}

void testConnection();
