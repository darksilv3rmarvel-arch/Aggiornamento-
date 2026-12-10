import { auth } from '../firebase';
import type { NovaStorageProfile } from '../types/nova';
import { apiUrl, wsUrl } from './platform';

let activeAccessMode: NovaStorageProfile | null = null;
let guestSessionCache: {
  token: string;
  guestId: string;
  expiresAt: number;
} | null = null;
let guestSessionInflight: Promise<string | null> | null = null;

export function setNovaAccessMode(mode: NovaStorageProfile | null): void {
  activeAccessMode = mode;
  if (mode !== 'guest') {
    guestSessionCache = null;
    guestSessionInflight = null;
  }
}

export function getNovaAccessMode(): NovaStorageProfile | null {
  return activeAccessMode;
}

export function clearGuestSessionToken(): void {
  guestSessionCache = null;
  guestSessionInflight = null;
}

export async function getFirebaseIdToken(forceRefresh = false): Promise<string | null> {
  try {
    if (typeof auth.authStateReady === 'function') {
      await auth.authStateReady();
    }
    const user = auth.currentUser;
    if (!user) return null;
    return await user.getIdToken(forceRefresh);
  } catch {
    return null;
  }
}

export async function ensureGuestSessionToken(forceRefresh = false): Promise<string | null> {
  const now = Date.now();
  if (!forceRefresh && guestSessionCache && guestSessionCache.expiresAt - now > 5 * 60_000) {
    return guestSessionCache.token;
  }
  if (!forceRefresh && guestSessionInflight) {
    return guestSessionInflight;
  }

  const run = (async () => {
    try {
      const resp = await fetch(apiUrl('/api/guest/session'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(
          guestSessionCache?.guestId ? { guestId: guestSessionCache.guestId } : {}
        ),
      });
      if (!resp.ok) {
        return null;
      }
      const data = (await resp.json().catch(() => null)) as {
        token?: string;
        guestId?: string;
        expiresAt?: number;
      } | null;
      if (data?.token && data?.guestId && typeof data.expiresAt === 'number') {
        guestSessionCache = {
          token: data.token,
          guestId: data.guestId,
          expiresAt: data.expiresAt,
        };
        return data.token;
      }
      return null;
    } catch {
      return null;
    } finally {
      guestSessionInflight = null;
    }
  })();

  guestSessionInflight = run;
  return run;
}

export async function authorizedFetch(
  input: RequestInfo | URL,
  init: RequestInit = {}
): Promise<Response> {
  const token = await getFirebaseIdToken();
  const headers = new Headers(init.headers);
  if (token && !headers.has('Authorization')) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  return fetch(input, {
    ...init,
    headers,
  });
}

export async function sessionAiFetch(
  authPath: string,
  guestPath: string,
  init: RequestInit = {}
): Promise<Response> {
  const firebaseToken = await getFirebaseIdToken(false);
  if (firebaseToken) {
    return authorizedFetch(apiUrl(authPath), init);
  }

  if (activeAccessMode === 'guest') {
    let token = await ensureGuestSessionToken(false);
    const makeHeaders = (t: string | null) => {
      const headers = new Headers(init.headers);
      if (t) {
        headers.set('X-Nova-Guest-Token', t);
      }
      headers.delete('Authorization');
      return headers;
    };
    let resp = await fetch(apiUrl(guestPath), {
      ...init,
      headers: makeHeaders(token),
    });
    if (resp.status === 401) {
      token = await ensureGuestSessionToken(true);
      if (token) {
        resp = await fetch(apiUrl(guestPath), {
          ...init,
          headers: makeHeaders(token),
        });
      }
    }
    return resp;
  }

  return authorizedFetch(apiUrl(authPath), init);
}

export function buildAuthenticatedWsUrl(baseWsUrl: string, token: string | null): string {
  if (!token) return baseWsUrl;
  const sep = baseWsUrl.includes('?') ? '&' : '?';
  return `${baseWsUrl}${sep}token=${encodeURIComponent(token)}`;
}

export function buildGuestWsUrl(baseWsUrl: string, guestToken: string | null): string {
  if (!guestToken) return baseWsUrl;
  const sep = baseWsUrl.includes('?') ? '&' : '?';
  return `${baseWsUrl}${sep}guestToken=${encodeURIComponent(guestToken)}`;
}

export async function getSessionWsConnection(wsPath: string): Promise<{
  url: string;
  initAuthPayload: { idToken?: string | null; guestToken?: string | null };
}> {
  const base = wsUrl(wsPath);
  const idToken = await getFirebaseIdToken();
  if (idToken) {
    return {
      url: buildAuthenticatedWsUrl(base, idToken),
      initAuthPayload: { idToken },
    };
  }
  if (activeAccessMode === 'guest') {
    const guestToken = await ensureGuestSessionToken(false);
    return {
      url: buildGuestWsUrl(base, guestToken),
      initAuthPayload: { guestToken },
    };
  }
  return {
    url: base,
    initAuthPayload: {},
  };
}
