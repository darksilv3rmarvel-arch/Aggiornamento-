import { useCallback, useEffect, useRef, useState } from 'react';
import type { User } from 'firebase/auth';
import { doc, onSnapshot } from 'firebase/firestore';
import { db } from '../firebase';
import { authorizedFetch } from '../utils/authFetch';
import { apiUrl, isNativeAndroid } from '../utils/platform';
import {
  downloadAndVerifyApkNative,
  getInstalledAppVersion,
  launchNativeApkInstaller,
  openInstallPermissionSettings,
  type DownloadProgressEvent,
  type InstalledAppVersionInfo,
} from '../utils/nativeUpdater';

export interface ApprovedUpdateRelease {
  versionName: string;
  versionCode: number;
  changelog: string;
  apkUrl: string;
  releasePageUrl?: string | null;
  assetName: string;
  sizeBytes?: number | null;
  sha256: string;
  sourceRepo?: string | null;
  publishedAt: string;
  approvedAt?: string;
}

export interface WebLiveVersionInfo {
  appName: string;
  versionName: string;
  versionCode: number;
  updatedAt: string | null;
  buildTime?: string | null;
  changelogSummary?: string | null;
  changes?: string[];
}

export type UpdateInstallStatus =
  | 'idle'
  | 'checking'
  | 'downloading'
  | 'verifying'
  | 'permission_required'
  | 'installing'
  | 'cancelled'
  | 'completed'
  | 'error';

const PENDING_TARGET_KEY = 'NOVA_PENDING_UPDATE_TARGET';
const PENDING_WEB_TARGET_KEY = 'NOVA_PENDING_WEB_UPDATE';
const DEVICE_ID_KEY = 'NOVA_DEVICE_INSTALL_ID';

function getOrCreateDeviceId(): string {
  try {
    const existing = (localStorage.getItem(DEVICE_ID_KEY) || '').trim();
    if (/^[a-zA-Z0-9_-]{6,64}$/.test(existing)) {
      return existing;
    }
    const generated = `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(DEVICE_ID_KEY, generated);
    return generated;
  } catch {
    return `dev_${Date.now().toString(36)}`;
  }
}

export function isNewerVersion(
  approved: { versionName: string; versionCode: number } | null,
  installed: InstalledAppVersionInfo | null
): boolean {
  if (!approved) return false;
  if (!installed) return true;
  if (
    installed.isNativeAndroid &&
    approved.versionCode > 0 &&
    installed.versionCode > 0
  ) {
    return approved.versionCode > installed.versionCode;
  }

  const parseSemver = (v: string): number[] => {
    const m = v.match(/(\d+)\.(\d+)(?:\.(\d+))?/);
    if (!m) return [0, 0, 0];
    return [Number(m[1] || 0), Number(m[2] || 0), Number(m[3] || 0)];
  };

  const a = parseSemver(approved.versionName);
  const b = parseSemver(installed.versionName);
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] > b[i];
  }
  return approved.versionCode > installed.versionCode;
}

export function useAppUpdates(user: User | null) {
  const [installedVersion, setInstalledVersion] =
    useState<InstalledAppVersionInfo | null>(null);
  const [approvedRelease, setApprovedRelease] =
    useState<ApprovedUpdateRelease | null>(null);
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [isChecking, setIsChecking] = useState(false);
  const [installStatus, setInstallStatus] = useState<UpdateInstallStatus>('idle');
  const [downloadProgress, setDownloadProgress] =
    useState<DownloadProgressEvent | null>(null);
  const [installError, setInstallError] = useState<string | null>(null);
  const [postUpdateMessage, setPostUpdateMessage] = useState<string | null>(null);
  const [lastCheckedAt, setLastCheckedAt] = useState<string | null>(null);
  const [webUpdateReady, setWebUpdateReady] = useState(false);
  const [webLatestRelease, setWebLatestRelease] = useState<WebLiveVersionInfo | null>(null);
  const [isApplyingWebUpdate, setIsApplyingWebUpdate] = useState(false);

  const installedRef = useRef<InstalledAppVersionInfo | null>(null);
  installedRef.current = installedVersion;

  const refreshInstalledVersion = useCallback(async () => {
    const info = await getInstalledAppVersion();
    setInstalledVersion(info);
    installedRef.current = info;

    // Post-install verification check across restarts (Android APK)
    try {
      const rawPending = localStorage.getItem(PENDING_TARGET_KEY);
      if (rawPending) {
        const parsed = JSON.parse(rawPending) as {
          versionCode?: number;
          versionName?: string;
        };
        if (
          info.isNativeAndroid &&
          typeof parsed.versionCode === 'number' &&
          info.versionCode >= parsed.versionCode
        ) {
          setPostUpdateMessage(
            `Aggiornamento completato con successo alla versione ${info.versionName} (build ${info.versionCode}). Tutte le chat e la memoria locale sono state mantenute.`
          );
          localStorage.removeItem(PENDING_TARGET_KEY);
        }
      }

      const rawWebPending = localStorage.getItem(PENDING_WEB_TARGET_KEY);
      if (rawWebPending && !info.isNativeAndroid) {
        localStorage.removeItem(PENDING_WEB_TARGET_KEY);
        setPostUpdateMessage(
          `App Web/PWA aggiornata alla versione ${info.versionName} (build ${info.versionCode}). Tutte le chat e i dati locali sono stati preservati.`
        );
      }
    } catch {
      // Ignore parse errors
    }

    return info;
  }, []);

  const syncDeviceRegistration = useCallback(
    async (versionInfo: InstalledAppVersionInfo) => {
      if (!user || user.isAnonymous || !user.emailVerified) return;
      try {
        const deviceId = getOrCreateDeviceId();
        await authorizedFetch(apiUrl('/api/devices/fcm-token'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            deviceId,
            platform: versionInfo.isNativeAndroid ? 'android' : 'web',
            appVersionName: versionInfo.versionName,
            appVersionCode: versionInfo.versionCode,
          }),
        });
      } catch {
        // Non-blocking background registration
      }
    },
    [user]
  );

  const checkForUpdates = useCallback(async () => {
    setIsChecking(true);
    try {
      const info = await refreshInstalledVersion();

      if (!isNativeAndroid()) {
        let swHasWaiting = false;
        if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
          try {
            const regs = await navigator.serviceWorker.getRegistrations();
            for (const reg of regs) {
              await reg.update().catch(() => undefined);
              if (reg.waiting) {
                swHasWaiting = true;
              }
            }
          } catch {
            // Non-blocking Service Worker check
          }
        }

        // Public live Web/PWA version check (works on iPhone Safari, Android Chrome, and Guest mode)
        let webMetaNewer = false;
        try {
          const ts = Date.now();
          let webResp = await fetch(apiUrl(`/api/updates/web-version?t=${ts}`), {
            cache: 'no-store',
          }).catch(() => null);
          if (!webResp || !webResp.ok) {
            webResp = await fetch(apiUrl(`/nova-version.json?t=${ts}`), {
              cache: 'no-store',
            }).catch(() => null);
          }
          if (webResp && webResp.ok) {
            const webData = (await webResp.json()) as Partial<WebLiveVersionInfo>;
            if (typeof webData.versionName === 'string' && typeof webData.versionCode === 'number') {
              const liveWeb: WebLiveVersionInfo = {
                appName: webData.appName || 'NOVA AI',
                versionName: webData.versionName,
                versionCode: webData.versionCode,
                updatedAt: webData.updatedAt || null,
                buildTime: webData.buildTime || null,
                changelogSummary: webData.changelogSummary || null,
                changes: Array.isArray(webData.changes) ? webData.changes : [],
              };
              setWebLatestRelease(liveWeb);
              webMetaNewer = isNewerVersion(
                { versionName: liveWeb.versionName, versionCode: liveWeb.versionCode },
                info
              );
            }
          }
        } catch {
          // Non-blocking Web version check
        }

        if (swHasWaiting || webMetaNewer) {
          setWebUpdateReady(true);
        }
      }

      if (user && !user.isAnonymous && user.emailVerified) {
        const params = new URLSearchParams({
          installedVersionCode: String(info.versionCode),
          installedVersionName: info.versionName,
        });
        const resp = await authorizedFetch(
          apiUrl(`/api/updates/latest?${params.toString()}`),
          { cache: 'no-store' }
        );
        if (resp.ok) {
          const data = (await resp.json()) as {
            hasApprovedRelease?: boolean;
            approvedRelease?: ApprovedUpdateRelease | null;
          };
          if (data.hasApprovedRelease && data.approvedRelease) {
            setApprovedRelease(data.approvedRelease);
            setUpdateAvailable(isNewerVersion(data.approvedRelease, info));
          }
        }
      }

      setLastCheckedAt(new Date().toISOString());
    } catch {
      // Offline check failure leaves current known state intact
    } finally {
      setIsChecking(false);
    }
  }, [user, refreshInstalledVersion]);

  const applyWebUpdate = useCallback(async () => {
    if (isNativeAndroid()) return;
    setIsApplyingWebUpdate(true);
    try {
      try {
        localStorage.setItem(
          PENDING_WEB_TARGET_KEY,
          JSON.stringify({
            appliedAt: new Date().toISOString(),
            targetVersion: webLatestRelease?.versionName || installedRef.current?.versionName || null,
          })
        );
      } catch {
        // Ignore storage error
      }

      if (typeof window.__novaUpdateSW === 'function') {
        await window.__novaUpdateSW(false).catch(() => undefined);
      }
      if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        for (const reg of regs) {
          await reg.update().catch(() => undefined);
          if (reg.waiting) {
            reg.waiting.postMessage({ type: 'SKIP_WAITING' });
          }
        }
      }
      if (typeof caches !== 'undefined') {
        const keys = await caches.keys();
        await Promise.all(
          keys
            .filter(
              (key) =>
                key.includes('workbox') ||
                key.includes('precache') ||
                key.includes('nova-core-static')
            )
            .map((key) => caches.delete(key))
        );
      }
      await new Promise((r) => window.setTimeout(r, 150));
    } catch {
      // Ignore cache clear failures and force clean reload
    } finally {
      window.location.reload();
    }
  }, [webLatestRelease]);

  // Listen for Service Worker update events dispatched from main.tsx
  useEffect(() => {
    if (isNativeAndroid()) return;
    const onSwReady = () => {
      setWebUpdateReady(true);
    };
    const onSwController = () => {
      void refreshInstalledVersion();
    };
    window.addEventListener('nova:sw-update-ready', onSwReady);
    window.addEventListener('nova:sw-controller-changed', onSwController);
    return () => {
      window.removeEventListener('nova:sw-update-ready', onSwReady);
      window.removeEventListener('nova:sw-controller-changed', onSwController);
    };
  }, [refreshInstalledVersion]);

  // Startup check + device version sync
  useEffect(() => {
    let active = true;
    const init = async () => {
      const info = await refreshInstalledVersion();
      if (!active) return;
      if (user) {
        await syncDeviceRegistration(info);
      }
      await checkForUpdates();
    };
    void init();
    return () => {
      active = false;
    };
  }, [user, refreshInstalledVersion, syncDeviceRegistration, checkForUpdates]);

  // Real-time Firestore listener on Manager-approved release (works across server restarts)
  useEffect(() => {
    if (!user || user.isAnonymous || !user.emailVerified) {
      setApprovedRelease(null);
      setUpdateAvailable(false);
      return;
    }

    const ref = doc(db, 'appMeta', 'approvedRelease');
    const unsub = onSnapshot(
      ref,
      (snap) => {
        if (!snap.exists()) return;
        const d = snap.data() as Partial<ApprovedUpdateRelease>;
        if (!d.versionName || !d.apkUrl || !d.sha256 || typeof d.versionCode !== 'number') {
          return;
        }
        const rel: ApprovedUpdateRelease = {
          versionName: d.versionName,
          versionCode: d.versionCode,
          changelog: d.changelog || '',
          apkUrl: d.apkUrl,
          assetName: d.assetName || `NOVA-AI-v${d.versionName}.apk`,
          sizeBytes: typeof d.sizeBytes === 'number' ? d.sizeBytes : null,
          sha256: d.sha256,
          sourceRepo: d.sourceRepo || null,
          publishedAt: d.publishedAt || '',
        };
        setApprovedRelease(rel);
        setUpdateAvailable(isNewerVersion(rel, installedRef.current));
      },
      () => {
        // Ignore transient permission/offline listener notice; server polling handles fallback
      }
    );

    return () => unsub();
  }, [user]);

  // Foreground resume & periodic background polling (every 5 minutes)
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void checkForUpdates();
      }
    };
    const onFocus = () => {
      void checkForUpdates();
    };
    window.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('focus', onFocus);
    const intervalId = window.setInterval(() => {
      void checkForUpdates();
    }, 5 * 60 * 1000);

    return () => {
      window.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('focus', onFocus);
      window.clearInterval(intervalId);
    };
  }, [checkForUpdates]);

  const startInAppUpdate = useCallback(async () => {
    setInstallError(null);

    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      setInstallStatus('error');
      setInstallError(
        'Connessione internet assente: ricollegati alla rete per scaricare e verificare l’aggiornamento.'
      );
      return;
    }

    if (!approvedRelease) {
      setInstallStatus('error');
      setInstallError('Nessun aggiornamento approvato dal Manager è attualmente disponibile.');
      return;
    }

    if (!isNativeAndroid()) {
      // Browser fallback: trigger verified download cleanly
      const link = document.createElement('a');
      link.href = approvedRelease.apkUrl;
      link.download = approvedRelease.assetName || 'NOVA-AI.apk';
      link.rel = 'noopener noreferrer';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setInstallStatus('completed');
      return;
    }

    try {
      const currentInfo = await refreshInstalledVersion();
      if (!currentInfo.canRequestPackageInstalls) {
        setInstallStatus('permission_required');
        setInstallError(
          'Per installare l’aggiornamento Android, abilita «Consenti da questa origine» per NOVA nelle impostazioni del dispositivo.'
        );
        return;
      }

      setInstallStatus('downloading');
      setDownloadProgress({ downloadedBytes: 0, totalBytes: approvedRelease.sizeBytes || 0, percent: 0 });

      const downloaded = await downloadAndVerifyApkNative(
        {
          url: approvedRelease.apkUrl,
          expectedSha256: approvedRelease.sha256,
          fileName: approvedRelease.assetName || `NOVA-AI-v${approvedRelease.versionName}.apk`,
        },
        (evt) => {
          setDownloadProgress(evt);
        }
      );

      setInstallStatus('verifying');
      if (downloaded.sha256.toLowerCase() !== approvedRelease.sha256.toLowerCase()) {
        setInstallStatus('error');
        setInstallError(
          'Verifica di integrità SHA-256 non superata: il pacchetto scaricato non corrisponde alla release approvata. Riprova.'
        );
        return;
      }

      // Record target before launching Android Package Installer so next launch confirms upgrade
      try {
        localStorage.setItem(
          PENDING_TARGET_KEY,
          JSON.stringify({
            versionCode: approvedRelease.versionCode,
            versionName: approvedRelease.versionName,
          })
        );
      } catch {
        // Ignore storage error
      }

      setInstallStatus('installing');
      const result = await launchNativeApkInstaller(downloaded.filePath);
      if (result.status === 'cancelled') {
        setInstallStatus('cancelled');
        setInstallError(
          'Installazione annullata dall’utente. Puoi riprovare in qualsiasi momento dal pulsante AGGIORNAMENTO.'
        );
        return;
      }
      if (result.status === 'permission_required') {
        setInstallStatus('permission_required');
        setInstallError(
          result.message ||
            'Autorizzazione «Consenti da questa origine» richiesta prima di avviare l’installazione.'
        );
        return;
      }
      if (result.status === 'error') {
        setInstallStatus('error');
        setInstallError(result.message || 'Errore durante l’avvio del programma di installazione Android.');
        return;
      }

      setInstallStatus('completed');
    } catch (err) {
      setInstallStatus('error');
      const raw = err instanceof Error ? err.message : String(err);
      setInstallError(raw || 'Download interrotto o non verificabile. Riprova.');
    }
  }, [approvedRelease, refreshInstalledVersion]);

  const handleOpenPermissionSettings = useCallback(async () => {
    await openInstallPermissionSettings();
  }, []);

  const resetInstallState = useCallback(() => {
    setInstallStatus('idle');
    setInstallError(null);
    setDownloadProgress(null);
  }, []);

  return {
    installedVersion,
    approvedRelease,
    webLatestRelease,
    updateAvailable,
    webUpdateReady,
    isApplyingWebUpdate,
    lastCheckedAt,
    bannerMessage: updateAvailable
      ? 'È disponibile un nuovo aggiornamento di Nova'
      : webUpdateReady
        ? 'È disponibile una versione aggiornata dell’interfaccia Nova'
        : null,
    isChecking,
    installStatus,
    downloadProgress,
    installError,
    postUpdateMessage,
    dismissPostUpdateMessage: () => setPostUpdateMessage(null),
    checkForUpdates,
    applyWebUpdate,
    startInAppUpdate,
    openUnknownSourcesSettings: handleOpenPermissionSettings,
    resetInstallState,
  };
}
