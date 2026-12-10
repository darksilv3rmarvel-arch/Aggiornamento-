import { useCallback, useEffect, useState } from 'react';
import { apiUrl, DEFAULT_REMOTE_BACKEND } from '../utils/platform';

export const STORAGE_KEY_ANDROID_RELEASE_SOURCE = 'NOVA_ANDROID_RELEASE_SOURCE';
const RELEASE_SYNC_EVENT = 'nova-android-release-source-changed';

export interface AndroidReleaseInfo {
  available: boolean;
  verified: boolean;
  configured: boolean;
  version: string | null;
  downloadUrl: string | null;
  releasePageUrl: string | null;
  assetName: string | null;
  sizeBytes: number | null;
  publishedAt: string | null;
  reason: string;
}

const INITIAL_RELEASE_STATE: AndroidReleaseInfo = {
  available: false,
  verified: false,
  configured: false,
  version: null,
  downloadUrl: null,
  releasePageUrl: null,
  assetName: null,
  sizeBytes: null,
  publishedAt: null,
  reason: 'checking',
};

export const DEFAULT_ANDROID_GITHUB_REPO = 'darksilv3rmarvel-arch/Aggiornamento-';

export function normalizeAndroidReleaseSource(raw: string): string {
  let trimmed = raw.trim();
  if (!trimmed) return '';

  try {
    const maybeRedirect = new URL(trimmed);
    if (
      maybeRedirect.hostname.toLowerCase().endsWith('google.com') &&
      maybeRedirect.pathname === '/url'
    ) {
      const target = maybeRedirect.searchParams.get('q') || maybeRedirect.searchParams.get('url');
      if (target) trimmed = target.trim();
    }
  } catch {
    // not a URL wrapper
  }

  const withoutTrailing = trimmed.replace(/\/+$/, '');
  const slugNoGit = withoutTrailing.replace(/\.git$/i, '');
  if (/^[a-zA-Z0-9_.-]{1,100}\/[a-zA-Z0-9_.-]{1,100}$/.test(slugNoGit)) {
    return slugNoGit;
  }

  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:' && parsed.hostname.toLowerCase() === 'github.com') {
      const repoOnlyMatch = parsed.pathname.match(/^\/([^/]+)\/([^/]+?)(?:\.git)?\/?$/i);
      if (repoOnlyMatch) {
        return `${repoOnlyMatch[1]}/${repoOnlyMatch[2]}`;
      }
    }
  } catch {
    // keep raw URL/input for server validation
  }

  return trimmed;
}

export function readConfiguredAndroidReleaseSource(): string {
  try {
    const saved = (localStorage.getItem(STORAGE_KEY_ANDROID_RELEASE_SOURCE) || '').trim();
    if (saved) return normalizeAndroidReleaseSource(saved);
  } catch {
    // Ignore storage read errors
  }
  const envUrl = (import.meta.env.VITE_ANDROID_APK_URL || '').trim();
  if (envUrl) return envUrl;
  const envRepo = (import.meta.env.VITE_GITHUB_REPO || '').trim();
  if (envRepo) return normalizeAndroidReleaseSource(envRepo);
  return DEFAULT_ANDROID_GITHUB_REPO;
}

export function buildDirectApkEndpointUrl(source?: string): string {
  const pathWithQuery = (() => {
    const cleaned = normalizeAndroidReleaseSource(source || '');
    const basePath = '/api/release/android/download';
    if (!cleaned || cleaned.toLowerCase() === DEFAULT_ANDROID_GITHUB_REPO.toLowerCase()) {
      return basePath;
    }
    const params = new URLSearchParams();
    if (/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(cleaned)) {
      params.set('repo', cleaned);
    } else {
      params.set('releaseUrl', cleaned);
    }
    return `${basePath}?${params.toString()}`;
  })();

  const resolved = apiUrl(pathWithQuery);
  if (/^https?:\/\//i.test(resolved)) {
    return resolved;
  }
  if (typeof window !== 'undefined' && window.location?.origin) {
    const host = window.location.hostname.toLowerCase();
    if (host.startsWith('ais-dev-')) {
      return `${DEFAULT_REMOTE_BACKEND}${resolved}`;
    }
    return `${window.location.origin}${resolved}`;
  }
  return `${DEFAULT_REMOTE_BACKEND}${resolved}`;
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall back to execCommand below (iOS Safari / iframe fallback)
  }

  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.top = '0';
    textarea.style.left = '-9999px';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, textarea.value.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export function useAndroidApkRelease() {
  const [savedSource, setSavedSource] = useState<string>(() =>
    readConfiguredAndroidReleaseSource()
  );
  const [isChecking, setIsChecking] = useState(false);
  const [releaseInfo, setReleaseInfo] = useState<AndroidReleaseInfo>(INITIAL_RELEASE_STATE);

  const checkRelease = useCallback(async (sourceOverride?: string, forceRefresh = false) => {
    const trimmed = (sourceOverride ?? savedSource).trim();
    if (!trimmed) {
      // Still ask server in case ANDROID_GITHUB_REPO / ANDROID_APK_URL is configured server-side
      setIsChecking(true);
      try {
        const noSourceUrl = forceRefresh ? '/api/release/android?refresh=1' : '/api/release/android';
        const resp = await fetch(apiUrl(noSourceUrl), { cache: 'no-store' });
        if (resp.ok) {
          const data = (await resp.json()) as AndroidReleaseInfo;
          setReleaseInfo({
            available: Boolean(data.available && data.verified && data.downloadUrl),
            verified: Boolean(data.verified),
            configured: Boolean(data.configured),
            version: data.version || null,
            downloadUrl: data.downloadUrl || null,
            releasePageUrl: data.releasePageUrl || null,
            assetName: data.assetName || null,
            sizeBytes: typeof data.sizeBytes === 'number' ? data.sizeBytes : null,
            publishedAt: data.publishedAt || null,
            reason: data.reason || 'not_configured',
          });
          return;
        }
      } catch {
        // Ignore and show not configured
      } finally {
        setIsChecking(false);
      }

      setReleaseInfo({
        available: false,
        verified: false,
        configured: false,
        version: null,
        downloadUrl: null,
        releasePageUrl: null,
        assetName: null,
        sizeBytes: null,
        publishedAt: null,
        reason: 'not_configured',
      });
      return;
    }

    setIsChecking(true);
    try {
      const params = new URLSearchParams();
      if (/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(trimmed)) {
        params.set('repo', trimmed);
      } else {
        params.set('releaseUrl', trimmed);
      }
      if (forceRefresh) {
        params.set('refresh', '1');
      }

      const resp = await fetch(apiUrl(`/api/release/android?${params.toString()}`), {
        cache: 'no-store',
      });
      if (!resp.ok) {
        const errData = (await resp.json().catch(() => ({}))) as Partial<AndroidReleaseInfo>;
        setReleaseInfo({
          available: false,
          verified: false,
          configured: true,
          version: null,
          downloadUrl: null,
          releasePageUrl: null,
          assetName: null,
          sizeBytes: null,
          publishedAt: null,
          reason: errData.reason || `http_${resp.status}`,
        });
        return;
      }

      const data = (await resp.json()) as AndroidReleaseInfo;
      setReleaseInfo({
        available: Boolean(data.available && data.verified && data.downloadUrl),
        verified: Boolean(data.verified),
        configured: Boolean(data.configured),
        version: data.version || null,
        downloadUrl: data.downloadUrl || null,
        releasePageUrl: data.releasePageUrl || null,
        assetName: data.assetName || null,
        sizeBytes: typeof data.sizeBytes === 'number' ? data.sizeBytes : null,
        publishedAt: data.publishedAt || null,
        reason: data.reason || 'unknown',
      });
    } catch {
      setReleaseInfo({
        available: false,
        verified: false,
        configured: true,
        version: null,
        downloadUrl: null,
        releasePageUrl: null,
        assetName: null,
        sizeBytes: null,
        publishedAt: null,
        reason: 'network_error',
      });
    } finally {
      setIsChecking(false);
    }
  }, [savedSource]);

  useEffect(() => {
    void checkRelease(savedSource);
  }, [savedSource, checkRelease]);

  useEffect(() => {
    const syncListener = () => {
      setSavedSource(readConfiguredAndroidReleaseSource());
    };
    window.addEventListener(RELEASE_SYNC_EVENT, syncListener);
    window.addEventListener('storage', syncListener);
    return () => {
      window.removeEventListener(RELEASE_SYNC_EVENT, syncListener);
      window.removeEventListener('storage', syncListener);
    };
  }, []);

  const saveReleaseSource = useCallback((rawSource: string) => {
    const cleaned = normalizeAndroidReleaseSource(rawSource);
    try {
      if (cleaned) {
        localStorage.setItem(STORAGE_KEY_ANDROID_RELEASE_SOURCE, cleaned);
      } else {
        localStorage.removeItem(STORAGE_KEY_ANDROID_RELEASE_SOURCE);
      }
    } catch {
      // Ignore storage errors
    }
    setSavedSource(cleaned);
    window.dispatchEvent(new CustomEvent(RELEASE_SYNC_EVENT));
  }, []);

  return {
    savedSource,
    isChecking,
    releaseInfo,
    checkRelease,
    saveReleaseSource,
  };
}
