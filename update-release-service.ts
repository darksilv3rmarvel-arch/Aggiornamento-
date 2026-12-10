import type { Express, Request, RequestHandler, Response } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getMessaging } from 'firebase-admin/messaging';
import { getFirebaseAdminApp } from './firebase-auth-middleware.ts';
import {
  collectRepositoryFilesForNovaAndroid,
  commitAndPushFullProjectToGithub,
  inspectGithubRepoDiff,
  resolveGithubAccessTokenFromSessionHeader,
} from './github-oauth-service.ts';
import {
  buildNovaVersionPublicPayload,
  bumpSemver,
  checkProjectCompleteness,
  readVersionManifest,
  recordReleaseIntoManifest,
  runLocalBuildVerification,
  type VersionBumpKind,
} from './version-service.ts';

import {
  DEFAULT_CONFIGURED_GITHUB_REPO,
  normalizeGithubRepoSlug,
  resolveConfiguredGithubRepoFromEnv,
} from './github-repo-config.ts';

export {
  DEFAULT_CONFIGURED_GITHUB_REPO,
  normalizeGithubRepoSlug,
  resolveConfiguredGithubRepoFromEnv,
};

export type CandidateBuildStatus =
  | 'idle'
  | 'building'
  | 'verified_candidate'
  | 'published'
  | 'error';

export interface CandidateReleaseRecord {
  versionName: string;
  versionCode: number;
  changelog: string;
  apkUrl: string;
  releasePageUrl: string | null;
  assetName: string;
  sizeBytes: number;
  sha256: string;
  sourceRepo: string | null;
  publishedAt: string | null;
  buildStatus: CandidateBuildStatus;
  workflowStatus: string | null;
  workflowConclusion: string | null;
  workflowRunUrl: string | null;
  preparedAt: string;
  preparedByUid: string;
}

export interface ApprovedReleaseRecord {
  versionName: string;
  versionCode: number;
  changelog: string;
  apkUrl: string;
  releasePageUrl: string | null;
  assetName: string;
  sizeBytes: number;
  sha256: string;
  sourceRepo: string | null;
  publishedAt: string;
  approvedAt: string;
  approvedByUid: string;
}

export interface RegisteredDeviceRecord {
  uid: string;
  deviceId: string;
  platform: 'android' | 'web' | 'ios';
  fcmToken: string | null;
  appVersionName: string | null;
  appVersionCode: number | null;
  updatedAt: string;
}

interface ReleaseRegistryState {
  githubRepo: string | null;
  directApkUrl: string | null;
  candidate: CandidateReleaseRecord | null;
  approvedRelease: ApprovedReleaseRecord | null;
  devices: Record<string, RegisteredDeviceRecord>;
}

const DEFAULT_REGISTRY_STATE: ReleaseRegistryState = {
  githubRepo: DEFAULT_CONFIGURED_GITHUB_REPO,
  directApkUrl: null,
  candidate: null,
  approvedRelease: null,
  devices: {},
};

const MAX_APK_VERIFY_BYTES = 220 * 1024 * 1024;

function isValidGithubRepoSlug(raw: string): boolean {
  return Boolean(normalizeGithubRepoSlug(raw));
}

function isAllowedApkDownloadUrl(rawUrl: string, configuredDirectUrl?: string | null): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'github.com' ||
      host === 'objects.githubusercontent.com' ||
      host === 'release-assets.githubusercontent.com' ||
      host.endsWith('.githubusercontent.com')
    ) {
      return true;
    }
    if (configuredDirectUrl && rawUrl === configuredDirectUrl) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function extractApkVersionMetadata(
  assetName: string,
  tagName?: string | null,
  releaseName?: string | null,
  fallbackCode = 1
): { versionName: string; versionCode: number } {
  const fromAssetCode = assetName.match(/-c(\d+)(?:[-.]|$)/i)?.[1];
  const fromTagBuild = (tagName || '').match(/-b(\d+)(?:[-.]|$)/i)?.[1];
  const parsedCode = Number(fromAssetCode || fromTagBuild || fallbackCode);
  const versionCode = Number.isInteger(parsedCode) && parsedCode >= 1 ? parsedCode : 1;

  const cleanTagVer = (tagName || '')
    .replace(/^v/i, '')
    .replace(/-b\d+$/i, '')
    .trim();
  const fromAssetVer = assetName.match(/v?(\d+\.\d+\.\d+(?:\.\d+)?)/i)?.[1] || '';
  const fromReleaseVer = (releaseName || '').match(/(\d+\.\d+\.\d+(?:\.\d+)?)/)?.[1] || '';

  const versionName =
    fromAssetVer ||
    (/^\d+\.\d+/.test(cleanTagVer) ? cleanTagVer : '') ||
    fromReleaseVer ||
    `1.0.${versionCode}`;

  return { versionName, versionCode };
}

export function compareSemverAndCode(
  candidateName: string | null | undefined,
  candidateCode: number | null | undefined,
  installedName: string | null | undefined,
  installedCode: number | null | undefined
): boolean {
  if (
    typeof candidateCode === 'number' &&
    Number.isFinite(candidateCode) &&
    candidateCode > 0 &&
    typeof installedCode === 'number' &&
    Number.isFinite(installedCode) &&
    installedCode > 0
  ) {
    if (candidateCode !== installedCode) {
      return candidateCode > installedCode;
    }
  }

  const parseSemver = (val: string | null | undefined): number[] => {
    if (!val) return [];
    const match = val.match(/(\d+)\.(\d+)(?:\.(\d+))?/);
    if (!match) return [];
    return [Number(match[1] || 0), Number(match[2] || 0), Number(match[3] || 0)];
  };

  const candParts = parseSemver(candidateName);
  const instParts = parseSemver(installedName);
  if (candParts.length === 3 && instParts.length === 3) {
    for (let i = 0; i < 3; i++) {
      if (candParts[i] !== instParts[i]) {
        return candParts[i] > instParts[i];
      }
    }
    return false;
  }

  return Boolean(
    typeof candidateCode === 'number' &&
      candidateCode > 0 &&
      (!installedCode || candidateCode > installedCode)
  );
}

export async function downloadAndComputeApkSha256(
  apkUrl: string,
  headers: Record<string, string> = {}
): Promise<{ sha256: string; sizeBytes: number }> {
  const resp = await fetch(apkUrl, {
    method: 'GET',
    redirect: 'follow',
    headers: {
      'User-Agent': 'nova-ai-release-verifier',
      ...headers,
    },
    signal: AbortSignal.timeout(90000),
  });

  if (!resp.ok || !resp.body) {
    throw new Error(`Download verifica APK fallito (HTTP ${resp.status}).`);
  }

  const contentLength = Number(resp.headers.get('content-length') || 0);
  if (contentLength > MAX_APK_VERIFY_BYTES) {
    throw new Error('Dimensione APK superiore al limite consentito di verifica.');
  }

  const hash = crypto.createHash('sha256');
  const reader = resp.body.getReader();
  let sizeBytes = 0;
  let headerBytes = Buffer.alloc(0);

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value || value.byteLength === 0) continue;

    const chunk = Buffer.from(value);
    sizeBytes += chunk.byteLength;
    if (sizeBytes > MAX_APK_VERIFY_BYTES) {
      throw new Error('File APK oltre il limite consentito durante lo streaming di verifica.');
    }

    if (headerBytes.length < 4) {
      const needed = 4 - headerBytes.length;
      headerBytes = Buffer.concat([headerBytes, chunk.subarray(0, needed)]);
    }
    hash.update(chunk);
  }

  if (sizeBytes < 1024) {
    throw new Error('Il file scaricato è troppo piccolo per essere un APK Android valido.');
  }

  // Standard APK files are ZIP archives starting with PK\x03\x04
  if (
    headerBytes.length < 4 ||
    headerBytes[0] !== 0x50 ||
    headerBytes[1] !== 0x4b ||
    headerBytes[2] !== 0x03 ||
    headerBytes[3] !== 0x04
  ) {
    throw new Error(
      'Il file scaricato non ha firma binaria APK/ZIP valida (possibile pagina HTML o asset non valido).'
    );
  }

  return {
    sha256: hash.digest('hex'),
    sizeBytes,
  };
}

export class CentralReleaseStore {
  private readonly rootDir: string;
  private readonly storeFilePath: string;
  private state: ReleaseRegistryState;

  constructor(rootDir: string, storeFileOverride?: string) {
    this.rootDir = rootDir;
    this.storeFilePath =
      storeFileOverride ||
      path.resolve(rootDir, '.nova-server-data', 'release-registry.json');
    this.state = this.loadStateFromDisk();
  }

  private loadStateFromDisk(): ReleaseRegistryState {
    try {
      if (!fs.existsSync(this.storeFilePath)) {
        return { ...DEFAULT_REGISTRY_STATE, devices: {} };
      }
      const parsed = JSON.parse(
        fs.readFileSync(this.storeFilePath, 'utf8')
      ) as Partial<ReleaseRegistryState>;
      return {
        githubRepo: typeof parsed.githubRepo === 'string' ? parsed.githubRepo : null,
        directApkUrl: typeof parsed.directApkUrl === 'string' ? parsed.directApkUrl : null,
        candidate: parsed.candidate || null,
        approvedRelease: parsed.approvedRelease || null,
        devices: parsed.devices && typeof parsed.devices === 'object' ? parsed.devices : {},
      };
    } catch {
      return { ...DEFAULT_REGISTRY_STATE, devices: {} };
    }
  }

  private persist(): void {
    const dir = path.dirname(this.storeFilePath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
    const tmpPath = `${this.storeFilePath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(this.state, null, 2), 'utf8');
    fs.renameSync(tmpPath, this.storeFilePath);
  }

  getConfiguredRepo(): string | null {
    return this.state.githubRepo || resolveConfiguredGithubRepoFromEnv(this.rootDir).repo || null;
  }

  getConfiguredDirectUrl(): string | null {
    return (
      this.state.directApkUrl ||
      (process.env.ANDROID_APK_URL || process.env.VITE_ANDROID_APK_URL || '').trim() ||
      null
    );
  }

  getCandidate(): CandidateReleaseRecord | null {
    return this.state.candidate;
  }

  getApprovedRelease(): ApprovedReleaseRecord | null {
    return this.state.approvedRelease;
  }

  setConfig(opts: { githubRepo?: string | null; directApkUrl?: string | null }): void {
    if (opts.githubRepo !== undefined) {
      this.state.githubRepo = opts.githubRepo;
    }
    if (opts.directApkUrl !== undefined) {
      this.state.directApkUrl = opts.directApkUrl;
    }
    this.persist();
  }

  setCandidate(candidate: CandidateReleaseRecord | null): void {
    this.state.candidate = candidate;
    this.persist();
  }

  publishCandidate(
    approvedByUid: string,
    changelogOverride?: string
  ): ApprovedReleaseRecord {
    if (!this.state.candidate) {
      throw new Error('Nessuna build verificata in attesa di approvazione.');
    }
    const cand = this.state.candidate;
    const nowIso = new Date().toISOString();
    const finalChangelog =
      typeof changelogOverride === 'string' && changelogOverride.trim()
        ? changelogOverride.trim().slice(0, 4000)
        : cand.changelog;

    const approved: ApprovedReleaseRecord = {
      versionName: cand.versionName,
      versionCode: cand.versionCode,
      changelog: finalChangelog,
      apkUrl: cand.apkUrl,
      releasePageUrl: cand.releasePageUrl,
      assetName: cand.assetName,
      sizeBytes: cand.sizeBytes,
      sha256: cand.sha256,
      sourceRepo: cand.sourceRepo,
      publishedAt: cand.publishedAt || nowIso,
      approvedAt: nowIso,
      approvedByUid,
    };

    this.state.approvedRelease = approved;
    this.state.candidate = {
      ...cand,
      changelog: finalChangelog,
      buildStatus: 'published',
    };
    this.persist();
    return approved;
  }

  upsertDevice(record: RegisteredDeviceRecord): void {
    const key = `${record.uid}:${record.deviceId}`;
    const prev = this.state.devices[key];
    this.state.devices[key] = {
      ...record,
      fcmToken: record.fcmToken || prev?.fcmToken || null,
    };
    this.persist();
  }

  listAndroidFcmTokens(): string[] {
    const tokens = new Set<string>();
    for (const dev of Object.values(this.state.devices)) {
      if (dev.platform === 'android' && dev.fcmToken && dev.fcmToken.trim().length > 12) {
        tokens.add(dev.fcmToken.trim());
      }
    }
    return Array.from(tokens);
  }

  getDeviceStats(): { total: number; androidWithFcm: number } {
    const all = Object.values(this.state.devices);
    return {
      total: all.length,
      androidWithFcm: all.filter((d) => d.platform === 'android' && Boolean(d.fcmToken)).length,
    };
  }
}

export interface RegisterUpdateRoutesDeps {
  store?: CentralReleaseStore;
  verifyApkFn?: (apkUrl: string, headers?: Record<string, string>) => Promise<{ sha256: string; sizeBytes: number }>;
  fetchFn?: typeof fetch;
}

export function registerUpdateReleaseRoutes(
  app: Express,
  rootDir: string,
  guards: { requireAuth: RequestHandler; requireManager: RequestHandler },
  deps: RegisterUpdateRoutesDeps = {}
): CentralReleaseStore {
  const store = deps.store ?? new CentralReleaseStore(rootDir);
  const verifyApk = deps.verifyApkFn ?? downloadAndComputeApkSha256;
  const fetchImpl = deps.fetchFn ?? fetch;

  const hasGoogleServicesJson = () =>
    fs.existsSync(path.resolve(rootDir, 'android/app/google-services.json'));

  const resolveGithubSyncToken = (req: Request): string =>
    resolveGithubAccessTokenFromSessionHeader(req.headers['x-github-session']) ||
    (process.env.GITHUB_SYNC_TOKEN || process.env.GITHUB_RELEASE_TOKEN || '').trim();

  // 0. PUBLIC WEB/PWA LIVE VERSION CHECK (zero Firestore quota; works for Safari, Chrome, and Guest mode)
  app.get('/api/updates/web-version', (_req: Request, res: Response) => {
    const manifest = readVersionManifest(rootDir);
    const approved = store.getApprovedRelease();
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
    res.setHeader('Pragma', 'no-cache');
    res.json({
      ...buildNovaVersionPublicPayload(manifest),
      approvedAndroidVersionName: approved?.versionName || null,
      approvedAndroidVersionCode: approved?.versionCode || null,
    });
  });

  // 1. AUTHENTICATED USER/MANAGER: Check central Manager-approved release ONLY (never exposes unapproved candidates)
  app.get('/api/updates/latest', guards.requireAuth, (req: Request, res: Response) => {
    const approved = store.getApprovedRelease();
    const rawInstalledCode = Number(req.query.installedVersionCode || 0);
    const installedVersionCode =
      Number.isInteger(rawInstalledCode) && rawInstalledCode > 0 ? rawInstalledCode : null;
    const installedVersionName =
      typeof req.query.installedVersionName === 'string'
        ? req.query.installedVersionName.trim().slice(0, 40) || null
        : null;

    if (!approved) {
      res.json({
        hasApprovedRelease: false,
        updateAvailable: false,
        approvedRelease: null,
        installedVersionCode,
        installedVersionName,
        serverRepoConfigured: Boolean(store.getConfiguredRepo() || store.getConfiguredDirectUrl()),
      });
      return;
    }

    const updateAvailable = compareSemverAndCode(
      approved.versionName,
      approved.versionCode,
      installedVersionName,
      installedVersionCode
    );

    res.json({
      hasApprovedRelease: true,
      updateAvailable,
      approvedRelease: approved,
      installedVersionCode,
      installedVersionName,
      serverRepoConfigured: Boolean(store.getConfiguredRepo() || store.getConfiguredDirectUrl()),
    });
  });

  // 2. AUTHENTICATED USER/MANAGER: Register device version & FCM push token under authenticated UID
  app.post('/api/devices/fcm-token', guards.requireAuth, (req: Request, res: Response) => {
    const uid = req.novaAuth!.uid;
    const rawDeviceId =
      typeof req.body?.deviceId === 'string' ? req.body.deviceId.trim() : '';
    if (!/^[a-zA-Z0-9_-]{3,128}$/.test(rawDeviceId)) {
      res.status(400).json({ error: 'Identificativo dispositivo non valido.' });
      return;
    }

    const rawPlatform = req.body?.platform;
    const platform: 'android' | 'web' | 'ios' =
      rawPlatform === 'android' || rawPlatform === 'ios' ? rawPlatform : 'web';

    const fcmToken =
      typeof req.body?.fcmToken === 'string' && req.body.fcmToken.trim().length <= 512
        ? req.body.fcmToken.trim() || null
        : null;
    const appVersionName =
      typeof req.body?.appVersionName === 'string' && req.body.appVersionName.trim().length <= 40
        ? req.body.appVersionName.trim() || null
        : null;
    const rawCode = Number(req.body?.appVersionCode);
    const appVersionCode = Number.isInteger(rawCode) && rawCode >= 0 ? rawCode : null;

    store.upsertDevice({
      uid,
      deviceId: rawDeviceId,
      platform,
      fcmToken,
      appVersionName,
      appVersionCode,
      updatedAt: new Date().toISOString(),
    });

    res.json({
      ok: true,
      uid,
      deviceId: rawDeviceId,
      platform,
      fcmTokenSaved: Boolean(fcmToken),
    });
  });

  // 3. MANAGER ONLY: Read central update workspace & configuration diagnostics
  app.get(
    '/api/admin/updates/state',
    guards.requireAuth,
    guards.requireManager,
    async (req: Request, res: Response) => {
      const githubRepo = store.getConfiguredRepo();
      const directApkUrl = store.getConfiguredDirectUrl();
      const deviceStats = store.getDeviceStats();

      let latestWorkflowRun: {
        status: string | null;
        conclusion: string | null;
        htmlUrl: string | null;
        updatedAt: string | null;
      } | null = null;

      if (githubRepo && isValidGithubRepoSlug(githubRepo)) {
        try {
          const headers: Record<string, string> = {
            Accept: 'application/vnd.github+json',
            'User-Agent': 'nova-ai-release-checker',
          };
          const ghToken =
            resolveGithubAccessTokenFromSessionHeader(req.headers['x-github-session']) ||
            (process.env.GITHUB_RELEASE_TOKEN || process.env.GITHUB_SYNC_TOKEN || '').trim();
          if (ghToken) {
            headers.Authorization = `Bearer ${ghToken}`;
          }
          const runResp = await fetchImpl(
            `https://api.github.com/repos/${githubRepo}/actions/workflows/android-apk.yml/runs?per_page=1`,
            { headers, signal: AbortSignal.timeout(5000) }
          );
          if (runResp.ok) {
            const runJson = (await runResp.json()) as {
              workflow_runs?: Array<{
                status?: string;
                conclusion?: string | null;
                html_url?: string;
                updated_at?: string;
              }>;
            };
            const first = runJson.workflow_runs?.[0];
            if (first) {
              latestWorkflowRun = {
                status: first.status || null,
                conclusion: first.conclusion ?? null,
                htmlUrl: first.html_url || null,
                updatedAt: first.updated_at || null,
              };
            }
          }
        } catch {
          // Non-fatal network check
        }
      }

      const projectFiles = collectRepositoryFilesForNovaAndroid(rootDir);
      const completeness = checkProjectCompleteness(projectFiles.map((f) => f.repoPath));
      const versionManifest = readVersionManifest(rootDir);
      const ghToken = resolveGithubSyncToken(req);

      res.json({
        ok: true,
        githubRepo,
        directApkUrl,
        candidate: store.getCandidate(),
        approvedRelease: store.getApprovedRelease(),
        latestWorkflowRun,
        hasGoogleServicesJson: hasGoogleServicesJson(),
        hasGithubReleaseToken: Boolean(
          (process.env.GITHUB_RELEASE_TOKEN || process.env.GITHUB_SYNC_TOKEN || '').trim()
        ),
        hasGithubSyncAuth: Boolean(ghToken),
        registeredDevicesCount: deviceStats.total,
        androidDevicesWithFcmCount: deviceStats.androidWithFcm,
        versionManifest,
        completeness,
      });
    }
  );

  // 3B. MANAGER ONLY: Pre-publish completeness, build verification (tsc/eslint/vite), and remote GitHub diff
  app.post(
    '/api/admin/updates/preflight',
    guards.requireAuth,
    guards.requireManager,
    async (req: Request, res: Response) => {
      const manifest = readVersionManifest(rootDir);
      const repoOverride =
        typeof req.body?.githubRepo === 'string' ? req.body.githubRepo.trim() : '';
      const rawTargetRepo =
        repoOverride ||
        store.getConfiguredRepo() ||
        manifest.lastSyncedGithubRepo ||
        resolveConfiguredGithubRepoFromEnv(rootDir).repo ||
        '';
      const targetRepo = rawTargetRepo ? normalizeGithubRepoSlug(rawTargetRepo) || '' : '';

      if (rawTargetRepo && !targetRepo) {
        res.status(400).json({ error: 'Formato repository GitHub non valido.' });
        return;
      }

      const projectFiles = collectRepositoryFilesForNovaAndroid(rootDir);
      const completeness = checkProjectCompleteness(projectFiles.map((f) => f.repoPath));
      const runChecks = req.body?.runChecks !== false;
      const buildVerification = runChecks ? await runLocalBuildVerification(rootDir) : null;

      const ghToken = resolveGithubSyncToken(req);
      const diff = targetRepo
        ? await inspectGithubRepoDiff(rootDir, {
            repoSlug: targetRepo,
            accessToken: ghToken || null,
            expectedLastSyncedSha: manifest.lastSyncedGithubCommitSha,
          })
        : null;

      const canPublishPackage = Boolean(
        completeness.ok &&
          (!buildVerification || buildVerification.passed) &&
          targetRepo &&
          ghToken &&
          (!diff || diff.ok)
      );

      res.json({
        ok: true,
        versionManifest: manifest,
        completeness,
        buildVerification,
        diff,
        targetRepo: targetRepo || null,
        hasGithubAuth: Boolean(ghToken),
        canPublishPackage,
      });
    }
  );

  // 3C. MANAGER ONLY: Full "CARICA AGGIORNAMENTO" workflow (Verify -> Bump -> Commit & Push -> Trigger APK + Web Update)
  app.post(
    '/api/admin/updates/publish-package',
    guards.requireAuth,
    guards.requireManager,
    async (req: Request, res: Response) => {
      const currentManifest = readVersionManifest(rootDir);

      const rawBump = typeof req.body?.bumpKind === 'string' ? req.body.bumpKind.trim() : 'patch';
      const bumpKind: VersionBumpKind =
        rawBump === 'keep' ||
        rawBump === 'patch' ||
        rawBump === 'minor' ||
        rawBump === 'major' ||
        rawBump === 'custom'
          ? rawBump
          : 'patch';

      const customVersion =
        typeof req.body?.customVersion === 'string' ? req.body.customVersion.trim() : '';
      const rawCodeOverride = Number(req.body?.versionCodeOverride || 0);
      const changelogNotesRaw =
        typeof req.body?.changelogNotes === 'string'
          ? req.body.changelogNotes.trim().slice(0, 6000)
          : '';
      const triggerAndroidBuild = req.body?.triggerAndroidBuild !== false;
      const buildAab = req.body?.buildAab === true;
      const createTag = req.body?.createTag !== false;
      const runChecks = req.body?.runChecks !== false;
      const confirmOverwriteRemote = req.body?.confirmOverwriteRemote === true;
      const expectedRemoteHeadSha =
        typeof req.body?.expectedRemoteHeadSha === 'string'
          ? req.body.expectedRemoteHeadSha.trim() || null
          : null;

      let targetVersionName: string;
      try {
        targetVersionName = bumpSemver(currentManifest.versionName, bumpKind, customVersion);
      } catch (err) {
        res.status(400).json({
          ok: false,
          stage: 'version',
          error: err instanceof Error ? err.message : 'Versione target non valida.',
        });
        return;
      }

      let targetVersionCode = currentManifest.versionCode;
      if (Number.isInteger(rawCodeOverride) && rawCodeOverride >= 1) {
        if (rawCodeOverride < currentManifest.versionCode) {
          res.status(400).json({
            ok: false,
            stage: 'version',
            error: `versionCode (${rawCodeOverride}) non può essere inferiore a quello attuale (${currentManifest.versionCode}) su Android.`,
          });
          return;
        }
        targetVersionCode = rawCodeOverride;
      } else if (bumpKind !== 'keep' || targetVersionName !== currentManifest.versionName) {
        targetVersionCode = currentManifest.versionCode + 1;
      }

      const repoOverride =
        typeof req.body?.githubRepo === 'string' ? req.body.githubRepo.trim() : '';
      const rawTargetRepo =
        repoOverride ||
        store.getConfiguredRepo() ||
        currentManifest.lastSyncedGithubRepo ||
        resolveConfiguredGithubRepoFromEnv(rootDir).repo ||
        '';
      const targetRepo = rawTargetRepo ? normalizeGithubRepoSlug(rawTargetRepo) || '' : '';

      if (!targetRepo) {
        res.status(400).json({
          ok: false,
          stage: 'config',
          error: 'Repository GitHub di destinazione non configurato.',
        });
        return;
      }

      const ghToken = resolveGithubSyncToken(req);
      if (!ghToken) {
        res.status(400).json({
          ok: false,
          stage: 'auth',
          error:
            'Autorizzazione GitHub mancante: configura GITHUB_SYNC_TOKEN nei Secrets del server oppure collega GitHub OAuth nel pannello Manager.',
        });
        return;
      }

      const preFiles = collectRepositoryFilesForNovaAndroid(rootDir);
      const completeness = checkProjectCompleteness(preFiles.map((f) => f.repoPath));
      if (!completeness.ok) {
        res.status(400).json({
          ok: false,
          stage: 'completeness',
          completeness,
          error:
            completeness.forbiddenLeakedPaths.length > 0
              ? `Rilevati file sensibili non consentiti nel pacchetto: ${completeness.forbiddenLeakedPaths.join(', ')}`
              : `File core mancanti nel progetto: ${completeness.missingRequiredFiles.join(', ')}`,
        });
        return;
      }

      const preDiff = await inspectGithubRepoDiff(rootDir, {
        repoSlug: targetRepo,
        accessToken: ghToken,
        expectedLastSyncedSha: currentManifest.lastSyncedGithubCommitSha,
      });

      if (!preDiff.ok) {
        res.status(502).json({
          ok: false,
          stage: 'github_preflight',
          diff: preDiff,
          error: preDiff.error || 'Impossibile verificare lo stato del repository GitHub remoto.',
        });
        return;
      }

      if (preDiff.remoteDiverged && !confirmOverwriteRemote) {
        res.status(409).json({
          ok: false,
          stage: 'conflict',
          diff: preDiff,
          error: `Il repository remoto (${targetRepo}) ha commit più recenti (${preDiff.remoteHeadSha?.slice(0, 7)}) rispetto all’ultima sincronizzazione. Conferma esplicitamente prima di procedere per evitare sovrascritture involontarie.`,
        });
        return;
      }

      const effectiveNotes =
        changelogNotesRaw ||
        currentManifest.pendingChanges.join('\n') ||
        `Aggiornamento NOVA AI v${targetVersionName} (build ${targetVersionCode}).`;

      // Snapshot tracked version files so any build/push failure restores clean local state
      const trackedPaths = [
        path.resolve(rootDir, 'version.json'),
        path.resolve(rootDir, 'package.json'),
        path.resolve(rootDir, 'CHANGELOG.md'),
        path.resolve(rootDir, 'dist', 'nova-version.json'),
      ];
      const snapshots = trackedPaths.map((p) => ({
        filePath: p,
        content: fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : null,
      }));
      const restoreSnapshots = () => {
        for (const snap of snapshots) {
          try {
            if (snap.content !== null) {
              const tmp = `${snap.filePath}.restore.tmp`;
              fs.writeFileSync(tmp, snap.content, 'utf8');
              fs.renameSync(tmp, snap.filePath);
            }
          } catch {
            // ignore secondary rollback errors
          }
        }
      };

      // Stage new version & changelog before running build + collecting repository snapshot
      recordReleaseIntoManifest(rootDir, {
        versionName: targetVersionName,
        versionCode: targetVersionCode,
        changelogNotes: effectiveNotes,
        githubRepo: targetRepo,
        githubBranch: preDiff.defaultBranch,
        publishWeb: true,
        androidWorkflowTriggered: false,
      });

      const buildVerification = runChecks ? await runLocalBuildVerification(rootDir) : null;
      if (buildVerification && !buildVerification.passed) {
        restoreSnapshots();
        res.status(422).json({
          ok: false,
          stage: 'verification',
          buildVerification,
          error:
            'Verifica pre-pubblicazione fallita (TypeScript, ESLint Rules o Build Vite). La pubblicazione è stata bloccata e il numero di versione ripristinato.',
        });
        return;
      }

      try {
        const firstLineSummary =
          effectiveNotes
            .split(/\r?\n/)
            .map((l: string) => l.replace(/^[-*•]\s*/, '').trim())
            .find(Boolean) || `Aggiornamento NOVA AI v${targetVersionName}`;

        const githubPush = await commitAndPushFullProjectToGithub(rootDir, {
          repoSlug: targetRepo,
          accessToken: ghToken,
          commitMessage: `release(v${targetVersionName}+${targetVersionCode}): ${firstLineSummary.slice(0, 90)}`,
          versionName: targetVersionName,
          versionCode: targetVersionCode,
          triggerBuild: triggerAndroidBuild,
          buildAab,
          createRelease: triggerAndroidBuild,
          createTag,
          expectedRemoteHeadSha: expectedRemoteHeadSha ?? preDiff.remoteHeadSha,
          confirmOverwriteRemote,
        });

        const finalManifest = recordReleaseIntoManifest(rootDir, {
          versionName: targetVersionName,
          versionCode: targetVersionCode,
          changelogNotes: effectiveNotes,
          githubRepo: githubPush.fullName,
          githubBranch: githubPush.defaultBranch,
          githubCommitSha: githubPush.commitSha,
          githubTag: githubPush.tagName,
          publishWeb: true,
          androidWorkflowTriggered: githubPush.buildTriggered,
        });

        store.setConfig({ githubRepo: githubPush.fullName });

        res.json({
          ok: true,
          versionManifest: finalManifest,
          completeness,
          buildVerification,
          githubPush,
          webVersionPayload: buildNovaVersionPublicPayload(finalManifest),
        });
      } catch (err) {
        restoreSnapshots();
        res.status(502).json({
          ok: false,
          stage: 'github_push',
          error:
            err instanceof Error
              ? err.message
              : 'Errore durante commit e push del pacchetto su GitHub.',
        });
      }
    }
  );

  // 4. MANAGER ONLY: Save central GitHub Repo / direct APK URL
  app.post(
    '/api/admin/updates/config',
    guards.requireAuth,
    guards.requireManager,
    (req: Request, res: Response) => {
      const rawRepo =
        typeof req.body?.githubRepo === 'string' ? req.body.githubRepo.trim() : undefined;
      const rawDirectUrl =
        typeof req.body?.directApkUrl === 'string' ? req.body.directApkUrl.trim() : undefined;

      const normalizedRepo =
        rawRepo !== undefined && rawRepo !== '' ? normalizeGithubRepoSlug(rawRepo) : null;

      if (rawRepo !== undefined && rawRepo !== '' && !normalizedRepo) {
        res.status(400).json({
          error:
            'Formato repository GitHub non valido (usa proprietario/repository o URL https://github.com/proprietario/repository).',
        });
        return;
      }

      if (rawDirectUrl !== undefined && rawDirectUrl !== '') {
        if (!isAllowedApkDownloadUrl(rawDirectUrl, rawDirectUrl)) {
          res.status(400).json({
            error: 'URL APK diretto non valido: richiesto protocollo HTTPS.',
          });
          return;
        }
      }

      store.setConfig({
        ...(rawRepo !== undefined ? { githubRepo: normalizedRepo } : {}),
        ...(rawDirectUrl !== undefined ? { directApkUrl: rawDirectUrl || null } : {}),
      });

      res.json({
        ok: true,
        githubRepo: store.getConfiguredRepo(),
        directApkUrl: store.getConfiguredDirectUrl(),
      });
    }
  );

  // 5. MANAGER ONLY — PHASE A: Inspect build, download & compute real SHA-256, stage candidate WITHOUT auto-publishing
  app.post(
    '/api/admin/updates/prepare',
    guards.requireAuth,
    guards.requireManager,
    async (req: Request, res: Response) => {
      const repoOverride =
        typeof req.body?.githubRepo === 'string' ? req.body.githubRepo.trim() : '';
      const directUrlOverride =
        typeof req.body?.apkUrl === 'string' ? req.body.apkUrl.trim() : '';
      const changelogInput =
        typeof req.body?.changelog === 'string' ? req.body.changelog.trim().slice(0, 4000) : '';
      const versionNameOverride =
        typeof req.body?.versionName === 'string' ? req.body.versionName.trim().slice(0, 40) : '';
      const versionCodeOverride = Number(req.body?.versionCode || 0);

      const rawRepoOrDefault = repoOverride || store.getConfiguredRepo() || '';
      const repo = rawRepoOrDefault ? normalizeGithubRepoSlug(rawRepoOrDefault) || '' : '';
      const directUrl = directUrlOverride || store.getConfiguredDirectUrl() || '';

      if (!rawRepoOrDefault && !directUrl) {
        res.status(400).json({
          error:
            'Collega prima il repository GitHub (es. darksilv3rmarvel-arch/Aggiornamento-) oppure specifica un URL HTTPS APK valido.',
        });
        return;
      }

      if (rawRepoOrDefault && !repo) {
        res.status(400).json({ error: 'Formato repository GitHub non valido.' });
        return;
      }

      const ghHeaders: Record<string, string> = {
        Accept: 'application/vnd.github+json',
        'User-Agent': 'nova-ai-release-preparer',
      };
      const ghToken =
        resolveGithubAccessTokenFromSessionHeader(req.headers['x-github-session']) ||
        (process.env.GITHUB_RELEASE_TOKEN || process.env.GITHUB_SYNC_TOKEN || '').trim();
      if (ghToken) {
        ghHeaders.Authorization = `Bearer ${ghToken}`;
      }

      try {
        let apkDownloadUrl = directUrl;
        let releasePageUrl: string | null = directUrl || null;
        let assetName = 'NOVA-AI.apk';
        let publishedAt: string | null = null;
        let tagName: string | null = null;
        let releaseName: string | null = null;
        let releaseBody = '';
        let workflowStatus: string | null = null;
        let workflowConclusion: string | null = null;
        let workflowRunUrl: string | null = null;

        if (repo && !directUrlOverride) {
          const publicGhHeaders: Record<string, string> = {
            Accept: 'application/vnd.github+json',
            'User-Agent': 'nova-ai-release-preparer',
          };
          const [initialReleaseResp, runsResp] = await Promise.all([
            fetchImpl(`https://api.github.com/repos/${repo}/releases/latest`, {
              headers: ghHeaders,
              signal: AbortSignal.timeout(8000),
            }),
            fetchImpl(
              `https://api.github.com/repos/${repo}/actions/workflows/android-apk.yml/runs?per_page=1`,
              { headers: ghHeaders, signal: AbortSignal.timeout(8000) }
            ).catch(() => null),
          ]);

          let releaseResp = initialReleaseResp;
          if ((releaseResp.status === 401 || releaseResp.status === 403) && ghHeaders.Authorization) {
            releaseResp = await fetchImpl(`https://api.github.com/repos/${repo}/releases/latest`, {
              headers: publicGhHeaders,
              signal: AbortSignal.timeout(8000),
            });
          }

          if (runsResp && runsResp.ok) {
            const runsJson = (await runsResp.json()) as {
              workflow_runs?: Array<{
                status?: string;
                conclusion?: string | null;
                html_url?: string;
              }>;
            };
            const latestRun = runsJson.workflow_runs?.[0];
            if (latestRun) {
              workflowStatus = latestRun.status || null;
              workflowConclusion = latestRun.conclusion ?? null;
              workflowRunUrl = latestRun.html_url || null;
            }
          }

          let resolvedFromFallback = false;
          if (!releaseResp.ok && (releaseResp.status === 401 || releaseResp.status === 403 || releaseResp.status === 429)) {
            const latestWebResp = await fetchImpl(`https://github.com/${repo}/releases/latest`, {
              redirect: 'manual',
              headers: { 'User-Agent': 'nova-ai-release-preparer' },
              signal: AbortSignal.timeout(8000),
            }).catch(() => null);
            const loc = latestWebResp?.headers.get('location') || '';
            const tagMarker = '/releases/tag/';
            const idx = loc.indexOf(tagMarker);
            const resolvedTag =
              idx !== -1
                ? decodeURIComponent(loc.slice(idx + tagMarker.length).split(/[?#]/)[0] || '').trim()
                : '';

            if (resolvedTag) {
              const assetsResp = await fetchImpl(
                `https://github.com/${repo}/releases/expanded_assets/${encodeURIComponent(resolvedTag)}`,
                {
                  headers: { 'User-Agent': 'nova-ai-release-preparer' },
                  signal: AbortSignal.timeout(8000),
                }
              ).catch(() => null);
              if (assetsResp && assetsResp.ok) {
                const html = await assetsResp.text();
                const expectedPrefix = `/${repo}/releases/download/`.toLowerCase();
                const hrefRegex = /href=["']([^"']+\.apk)["']/gi;
                let matchedApkPath: string | null = null;
                let match: RegExpExecArray | null;
                while ((match = hrefRegex.exec(html)) !== null) {
                  const candidate = match[1];
                  if (candidate && candidate.toLowerCase().startsWith(expectedPrefix)) {
                    matchedApkPath = candidate;
                    break;
                  }
                }
                if (matchedApkPath) {
                  apkDownloadUrl = `https://github.com${matchedApkPath}`;
                  releasePageUrl = `https://github.com/${repo}/releases/tag/${encodeURIComponent(resolvedTag)}`;
                  assetName = matchedApkPath.split('/').pop() || 'NOVA-AI.apk';
                  tagName = resolvedTag;
                  releaseName = resolvedTag;
                  resolvedFromFallback = true;
                }
              }
            }
          }

          if (!resolvedFromFallback) {
            if (!releaseResp.ok) {
              res.status(releaseResp.status === 404 ? 404 : 502).json({
                error:
                  releaseResp.status === 404
                    ? 'Nessuna GitHub Release ancora pubblicata in questo repository. Completa prima la compilazione su GitHub Actions.'
                    : `Errore GitHub Releases API (HTTP ${releaseResp.status}).`,
                workflowStatus,
                workflowConclusion,
                workflowRunUrl,
              });
              return;
            }

            const relData = (await releaseResp.json()) as {
              tag_name?: string;
              name?: string;
              body?: string;
              html_url?: string;
              published_at?: string;
              assets?: Array<{
                name?: string;
                browser_download_url?: string;
              }>;
            };

            const apkAsset = (relData.assets || []).find(
              (a) =>
                typeof a.name === 'string' &&
                a.name.toLowerCase().endsWith('.apk') &&
                Boolean(a.browser_download_url)
            );
            if (!apkAsset || !apkAsset.browser_download_url) {
              res.status(404).json({
                error:
                  'GitHub Release trovata, ma priva di allegato .apk compilato.',
                workflowStatus,
                workflowConclusion,
                workflowRunUrl,
              });
              return;
            }

            apkDownloadUrl = apkAsset.browser_download_url;
            releasePageUrl = relData.html_url || `https://github.com/${repo}/releases`;
            assetName = apkAsset.name || 'NOVA-AI.apk';
            publishedAt = relData.published_at || null;
            tagName = relData.tag_name || null;
            releaseName = relData.name || null;
            releaseBody = typeof relData.body === 'string' ? relData.body.trim() : '';
          }
        }

        if (!isAllowedApkDownloadUrl(apkDownloadUrl, directUrl || directUrlOverride)) {
          res.status(400).json({
            error:
              'URL APK non consentito: sono ammessi solo asset HTTPS di GitHub Releases o URL configurato dal Manager.',
          });
          return;
        }

        if (!repo && directUrl) {
          const parsedDirect = new URL(apkDownloadUrl);
          assetName = parsedDirect.pathname.split('/').filter(Boolean).pop() || 'NOVA-AI.apk';
        }

        // Verify APK file binary and compute authoritative SHA-256 checksum
        const downloadHeaders: Record<string, string> = {};
        if (ghToken && apkDownloadUrl.includes('github')) {
          downloadHeaders.Authorization = `Bearer ${ghToken}`;
        }
        const verifiedBinary = await verifyApk(apkDownloadUrl, downloadHeaders);

        const extracted = extractApkVersionMetadata(assetName, tagName, releaseName, 1);
        const finalVersionName = versionNameOverride || extracted.versionName;
        const finalVersionCode =
          Number.isInteger(versionCodeOverride) && versionCodeOverride >= 1
            ? versionCodeOverride
            : extracted.versionCode;

        const candidate: CandidateReleaseRecord = {
          versionName: finalVersionName,
          versionCode: finalVersionCode,
          changelog:
            changelogInput ||
            releaseBody ||
            `Aggiornamento NOVA Android v${finalVersionName} (build ${finalVersionCode}).`,
          apkUrl: apkDownloadUrl,
          releasePageUrl,
          assetName,
          sizeBytes: verifiedBinary.sizeBytes,
          sha256: verifiedBinary.sha256,
          sourceRepo: repo || null,
          publishedAt,
          buildStatus: 'verified_candidate',
          workflowStatus: workflowStatus || 'completed',
          workflowConclusion: workflowConclusion || 'success',
          workflowRunUrl,
          preparedAt: new Date().toISOString(),
          preparedByUid: req.novaAuth!.uid,
        };

        if (repo) {
          store.setConfig({ githubRepo: repo });
        }
        store.setCandidate(candidate);

        res.json({
          ok: true,
          candidate,
          autoPublished: false,
          message:
            'Build verificata e preparata con hash SHA-256. Nessun utente ha ancora ricevuto l’aggiornamento fino alla tua conferma esplicita.',
        });
      } catch (err) {
        res.status(502).json({
          error:
            err instanceof Error
              ? err.message
              : 'Impossibile verificare la build APK candidata.',
        });
      }
    }
  );

  // 6. MANAGER ONLY — PHASE B: Explicit "INVIA AGGIORNAMENTO AGLI UTENTI" Approval & Optional FCM Push
  app.post(
    '/api/admin/updates/publish',
    guards.requireAuth,
    guards.requireManager,
    async (req: Request, res: Response) => {
      const candidate = store.getCandidate();
      if (!candidate) {
        res.status(400).json({
          error:
            'Prepara e verifica prima una build candidata prima di inviare l’aggiornamento agli utenti.',
        });
        return;
      }

      const expectedSha256 =
        typeof req.body?.expectedSha256 === 'string'
          ? req.body.expectedSha256.trim().toLowerCase()
          : '';
      const expectedVersionCode = Number(req.body?.expectedVersionCode || 0);

      if (!expectedSha256 || expectedSha256 !== candidate.sha256.toLowerCase()) {
        res.status(409).json({
          error:
            'Verifica SHA-256 non corrispondente con la build candidata preparata. Ripeti la preparazione.',
        });
        return;
      }

      if (expectedVersionCode && expectedVersionCode !== candidate.versionCode) {
        res.status(409).json({
          error: 'VersionCode di conferma non corrispondente alla build candidata.',
        });
        return;
      }

      const changelogOverride =
        typeof req.body?.changelog === 'string' ? req.body.changelog : undefined;
      const approved = store.publishCandidate(req.novaAuth!.uid, changelogOverride);

      const fcmConfigured = hasGoogleServicesJson();
      const tokens = store.listAndroidFcmTokens();
      let sentCount = 0;
      let failedCount = 0;
      let fcmNote = '';

      if (!fcmConfigured) {
        fcmNote =
          'File android/app/google-services.json non presente: l’aggiornamento è attivo su controllo avvio/foreground/pulsante AGGIORNAMENTO; per push a app chiusa aggiungi google-services.json.';
      } else if (tokens.length === 0) {
        fcmNote =
          'Nessun token FCM Android registrato finora: i dispositivi rileveranno l’aggiornamento appena aprono NOVA o tornano in primo piano.';
      } else {
        try {
          const messaging = getMessaging(getFirebaseAdminApp(rootDir));
          const result = await messaging.sendEachForMulticast({
            tokens,
            notification: {
              title: `Aggiornamento NOVA ${approved.versionName} disponibile`,
              body: 'È disponibile un nuovo aggiornamento approvato di NOVA. Tocca per vedere le novità e aggiornare.',
            },
            data: {
              type: 'NOVA_APP_UPDATE',
              versionName: approved.versionName,
              versionCode: String(approved.versionCode),
              sha256: approved.sha256,
            },
            android: {
              priority: 'high',
            },
          });
          sentCount = result.successCount;
          failedCount = result.failureCount;
          fcmNote = `Notifica FCM inviata a ${sentCount} dispositivo/i Android.`;
        } catch (err) {
          failedCount = tokens.length;
          fcmNote = `Invio FCM server non disponibile (${
            err instanceof Error ? err.message : 'errore IAM/FCM'
          }): rilevamento garantito tramite controllo avvio/foreground e Firestore.`;
        }
      }

      res.json({
        ok: true,
        approvedRelease: approved,
        fcmReport: {
          fcmConfigured,
          eligibleTokens: tokens.length,
          sentCount,
          failedCount,
          note: fcmNote,
        },
      });
    }
  );

  return store;
}
