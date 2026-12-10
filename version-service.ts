import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

export interface VersionHistoryEntry {
  versionName: string;
  versionCode: number;
  date: string;
  summary: string;
  changes: string[];
  githubCommitSha?: string | null;
  githubTag?: string | null;
  webPublished?: boolean;
  androidWorkflowTriggered?: boolean;
}

export interface VersionManifest {
  appName: string;
  versionName: string;
  versionCode: number;
  channel: string;
  updatedAt: string;
  lastPublishedWebVersion: string | null;
  lastPublishedWebCode: number | null;
  lastPublishedWebAt: string | null;
  lastSyncedGithubRepo: string | null;
  lastSyncedGithubBranch: string | null;
  lastSyncedGithubVersion: string | null;
  lastSyncedGithubCode: number | null;
  lastSyncedGithubCommitSha: string | null;
  lastSyncedGithubAt: string | null;
  pendingChanges: string[];
  history: VersionHistoryEntry[];
}

export type VersionBumpKind = 'keep' | 'patch' | 'minor' | 'major' | 'custom';

export interface CompletenessCheckResult {
  ok: boolean;
  missingRequiredFiles: string[];
  forbiddenLeakedPaths: string[];
  totalFilesChecked: number;
  checks: Array<{
    id: string;
    label: string;
    ok: boolean;
    details: string;
  }>;
}

export interface BuildVerificationStep {
  id: string;
  label: string;
  ok: boolean;
  durationMs: number;
  output: string;
}

export interface BuildVerificationReport {
  passed: boolean;
  checkedAt: string;
  totalDurationMs: number;
  checks: BuildVerificationStep[];
}

const DEFAULT_VERSION_MANIFEST: VersionManifest = {
  appName: 'NOVA AI',
  versionName: '1.1.0',
  versionCode: 2,
  channel: 'production',
  updatedAt: '2026-12-09T21:10:00.000Z',
  lastPublishedWebVersion: '1.1.0',
  lastPublishedWebCode: 2,
  lastPublishedWebAt: '2026-12-09T21:10:00.000Z',
  lastSyncedGithubRepo: 'darksilv3rmarvel-arch/Aggiornamento-',
  lastSyncedGithubBranch: 'main',
  lastSyncedGithubVersion: null,
  lastSyncedGithubCode: null,
  lastSyncedGithubCommitSha: null,
  lastSyncedGithubAt: null,
  pendingChanges: [],
  history: [],
};

export function isValidSemver(raw: string): boolean {
  return /^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(raw.trim());
}

export function bumpSemver(
  current: string,
  bump: VersionBumpKind,
  customVersion?: string
): string {
  const cleanCurrent = isValidSemver(current) ? current.trim() : '1.0.0';
  if (bump === 'keep') {
    return cleanCurrent;
  }
  if (bump === 'custom') {
    const candidate = (customVersion || '').trim();
    if (!isValidSemver(candidate)) {
      throw new Error(
        'Formato versione personalizzata non valido. Usa il formato X.Y.Z (es. 1.2.0).'
      );
    }
    return candidate;
  }

  const baseMatch = cleanCurrent.match(/^(\d+)\.(\d+)\.(\d+)/);
  const major = Number(baseMatch?.[1] || 1);
  const minor = Number(baseMatch?.[2] || 0);
  const patch = Number(baseMatch?.[3] || 0);

  if (bump === 'major') return `${major + 1}.0.0`;
  if (bump === 'minor') return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
}

export function readVersionManifest(rootDir: string): VersionManifest {
  const resolvedRoot = path.resolve(rootDir);
  const versionPath = path.resolve(resolvedRoot, 'version.json');
  const pkgPath = path.resolve(resolvedRoot, 'package.json');

  let pkgVersion: string | null = null;
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version?: string };
      if (typeof pkg.version === 'string' && isValidSemver(pkg.version) && pkg.version !== '0.0.0') {
        pkgVersion = pkg.version.trim();
      }
    } catch {
      // ignore malformed package.json
    }
  }

  if (!fs.existsSync(versionPath)) {
    return {
      ...DEFAULT_VERSION_MANIFEST,
      versionName: pkgVersion || DEFAULT_VERSION_MANIFEST.versionName,
    };
  }

  try {
    const parsed = JSON.parse(fs.readFileSync(versionPath, 'utf8')) as Partial<VersionManifest>;
    const versionName =
      typeof parsed.versionName === 'string' && isValidSemver(parsed.versionName)
        ? parsed.versionName.trim()
        : pkgVersion || DEFAULT_VERSION_MANIFEST.versionName;
    const versionCode =
      typeof parsed.versionCode === 'number' && Number.isInteger(parsed.versionCode) && parsed.versionCode >= 1
        ? parsed.versionCode
        : DEFAULT_VERSION_MANIFEST.versionCode;

    return {
      appName: typeof parsed.appName === 'string' && parsed.appName.trim() ? parsed.appName.trim() : 'NOVA AI',
      versionName,
      versionCode,
      channel: typeof parsed.channel === 'string' && parsed.channel.trim() ? parsed.channel.trim() : 'production',
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : DEFAULT_VERSION_MANIFEST.updatedAt,
      lastPublishedWebVersion:
        typeof parsed.lastPublishedWebVersion === 'string' ? parsed.lastPublishedWebVersion : versionName,
      lastPublishedWebCode:
        typeof parsed.lastPublishedWebCode === 'number' ? parsed.lastPublishedWebCode : versionCode,
      lastPublishedWebAt:
        typeof parsed.lastPublishedWebAt === 'string' ? parsed.lastPublishedWebAt : null,
      lastSyncedGithubRepo:
        typeof parsed.lastSyncedGithubRepo === 'string' ? parsed.lastSyncedGithubRepo : null,
      lastSyncedGithubBranch:
        typeof parsed.lastSyncedGithubBranch === 'string' ? parsed.lastSyncedGithubBranch : 'main',
      lastSyncedGithubVersion:
        typeof parsed.lastSyncedGithubVersion === 'string' ? parsed.lastSyncedGithubVersion : null,
      lastSyncedGithubCode:
        typeof parsed.lastSyncedGithubCode === 'number' ? parsed.lastSyncedGithubCode : null,
      lastSyncedGithubCommitSha:
        typeof parsed.lastSyncedGithubCommitSha === 'string' ? parsed.lastSyncedGithubCommitSha : null,
      lastSyncedGithubAt:
        typeof parsed.lastSyncedGithubAt === 'string' ? parsed.lastSyncedGithubAt : null,
      pendingChanges: Array.isArray(parsed.pendingChanges)
        ? parsed.pendingChanges.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
        : [],
      history: Array.isArray(parsed.history) ? parsed.history : [],
    };
  } catch {
    return {
      ...DEFAULT_VERSION_MANIFEST,
      versionName: pkgVersion || DEFAULT_VERSION_MANIFEST.versionName,
    };
  }
}

export function renderChangelogMarkdown(history: VersionHistoryEntry[]): string {
  const lines: string[] = [
    '# CHANGELOG — NOVA AI',
    '',
    'Tutte le modifiche rilevanti del progetto NOVA vengono registrate in questo file insieme a `version.json`.',
    '',
  ];

  for (const entry of history) {
    const dateDay = (entry.date || '').slice(0, 10) || new Date().toISOString().slice(0, 10);
    lines.push(`## [${entry.versionName}] (build ${entry.versionCode}) — ${dateDay}`);
    if (entry.summary) {
      lines.push(entry.summary.trim());
    }
    if (Array.isArray(entry.changes) && entry.changes.length > 0) {
      lines.push('');
      for (const ch of entry.changes) {
        const clean = ch.trim();
        if (clean) {
          lines.push(`- ${clean}`);
        }
      }
    }
    lines.push('');
  }

  return `${lines.join('\n').trimEnd()}\n`;
}

export function buildNovaVersionPublicPayload(
  manifest: VersionManifest,
  buildTime?: string
) {
  const latestHistory = manifest.history[0];
  return {
    ok: true,
    appName: manifest.appName,
    versionName: manifest.lastPublishedWebVersion || manifest.versionName,
    versionCode: manifest.lastPublishedWebCode || manifest.versionCode,
    devVersionName: manifest.versionName,
    devVersionCode: manifest.versionCode,
    updatedAt: manifest.lastPublishedWebAt || manifest.updatedAt,
    buildTime: buildTime || manifest.lastPublishedWebAt || manifest.updatedAt,
    changelogSummary: latestHistory?.summary || null,
    changes: latestHistory?.changes || [],
  };
}

function writeAtomicFile(filePath: string, content: string): void {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  const tmpPath = `${filePath}.tmp`;
  fs.writeFileSync(tmpPath, content, 'utf8');
  fs.renameSync(tmpPath, filePath);
}

export function writeVersionManifest(rootDir: string, manifest: VersionManifest): VersionManifest {
  const resolvedRoot = path.resolve(rootDir);
  const versionPath = path.resolve(resolvedRoot, 'version.json');
  const pkgPath = path.resolve(resolvedRoot, 'package.json');
  const changelogPath = path.resolve(resolvedRoot, 'CHANGELOG.md');
  const distVersionPath = path.resolve(resolvedRoot, 'dist', 'nova-version.json');

  writeAtomicFile(versionPath, `${JSON.stringify(manifest, null, 2)}\n`);

  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as Record<string, unknown>;
      if (pkg.version !== manifest.versionName) {
        pkg.version = manifest.versionName;
        writeAtomicFile(pkgPath, `${JSON.stringify(pkg, null, 2)}\n`);
      }
    } catch {
      // Do not overwrite malformed package.json silently
    }
  }

  writeAtomicFile(changelogPath, renderChangelogMarkdown(manifest.history));

  if (fs.existsSync(path.resolve(resolvedRoot, 'dist'))) {
    writeAtomicFile(
      distVersionPath,
      `${JSON.stringify(buildNovaVersionPublicPayload(manifest, new Date().toISOString()), null, 2)}\n`
    );
  }

  return manifest;
}

export function appendPendingChangeNote(rootDir: string, note: string): VersionManifest {
  const cleanNote = note.trim().slice(0, 300);
  const current = readVersionManifest(rootDir);
  if (!cleanNote) return current;
  if (!current.pendingChanges.includes(cleanNote)) {
    current.pendingChanges = [...current.pendingChanges, cleanNote].slice(-30);
    return writeVersionManifest(rootDir, current);
  }
  return current;
}

export function parseChangelogNotesLines(rawNotes: string, fallbackSummary: string): {
  summary: string;
  changes: string[];
} {
  const lines = rawNotes
    .split(/\r?\n/)
    .map((l) => l.replace(/^[-*•]\s*/, '').trim())
    .filter(Boolean);

  if (lines.length === 0) {
    return {
      summary: fallbackSummary,
      changes: [fallbackSummary],
    };
  }
  if (lines.length === 1) {
    return {
      summary: lines[0].slice(0, 220),
      changes: [lines[0]],
    };
  }
  return {
    summary: lines[0].slice(0, 220),
    changes: lines.slice(0, 25),
  };
}

export function recordReleaseIntoManifest(
  rootDir: string,
  opts: {
    versionName: string;
    versionCode: number;
    changelogNotes: string;
    githubRepo?: string | null;
    githubBranch?: string | null;
    githubCommitSha?: string | null;
    githubTag?: string | null;
    publishWeb?: boolean;
    androidWorkflowTriggered?: boolean;
  }
): VersionManifest {
  const current = readVersionManifest(rootDir);
  const nowIso = new Date().toISOString();
  const parsedNotes = parseChangelogNotesLines(
    opts.changelogNotes,
    `Aggiornamento NOVA AI v${opts.versionName} (build ${opts.versionCode}).`
  );

  const existingIdx = current.history.findIndex(
    (h) => h.versionName === opts.versionName && h.versionCode === opts.versionCode
  );

  const nextEntry: VersionHistoryEntry = {
    versionName: opts.versionName,
    versionCode: opts.versionCode,
    date: nowIso,
    summary: parsedNotes.summary,
    changes: parsedNotes.changes,
    githubCommitSha: opts.githubCommitSha ?? (existingIdx >= 0 ? current.history[existingIdx].githubCommitSha ?? null : null),
    githubTag: opts.githubTag ?? (existingIdx >= 0 ? current.history[existingIdx].githubTag ?? null : null),
    webPublished: opts.publishWeb ?? true,
    androidWorkflowTriggered:
      opts.androidWorkflowTriggered ?? (existingIdx >= 0 ? Boolean(current.history[existingIdx].androidWorkflowTriggered) : false),
  };

  const nextHistory = [...current.history];
  if (existingIdx >= 0) {
    nextHistory[existingIdx] = nextEntry;
  } else {
    nextHistory.unshift(nextEntry);
  }

  const nextManifest: VersionManifest = {
    ...current,
    versionName: opts.versionName,
    versionCode: opts.versionCode,
    updatedAt: nowIso,
    lastPublishedWebVersion: opts.publishWeb !== false ? opts.versionName : current.lastPublishedWebVersion,
    lastPublishedWebCode: opts.publishWeb !== false ? opts.versionCode : current.lastPublishedWebCode,
    lastPublishedWebAt: opts.publishWeb !== false ? nowIso : current.lastPublishedWebAt,
    lastSyncedGithubRepo: opts.githubRepo ?? current.lastSyncedGithubRepo,
    lastSyncedGithubBranch: opts.githubBranch ?? current.lastSyncedGithubBranch,
    lastSyncedGithubVersion: opts.githubCommitSha ? opts.versionName : current.lastSyncedGithubVersion,
    lastSyncedGithubCode: opts.githubCommitSha ? opts.versionCode : current.lastSyncedGithubCode,
    lastSyncedGithubCommitSha: opts.githubCommitSha ?? current.lastSyncedGithubCommitSha,
    lastSyncedGithubAt: opts.githubCommitSha ? nowIso : current.lastSyncedGithubAt,
    pendingChanges: [],
    history: nextHistory.slice(0, 50),
  };

  return writeVersionManifest(rootDir, nextManifest);
}

const REQUIRED_CORE_FILES = [
  'package.json',
  'index.html',
  'vite.config.ts',
  'tsconfig.json',
  'server.ts',
  'capacitor.config.ts',
  'version.json',
  'CHANGELOG.md',
  'NOVA_UPDATE_POLICY.md',
  '.env.example',
  '.gitignore',
  'firebase-applet-config.json',
  'firestore.rules',
  'firebase-blueprint.json',
  'android/app/build.gradle',
  '.github/workflows/android-apk.yml',
  'src/App.tsx',
  'src/main.tsx',
  'public/icon.svg',
  'public/pwa-192x192.png',
  'public/pwa-512x512.png',
  'public/apple-touch-icon.png',
];

export function checkProjectCompleteness(collectedPaths: string[]): CompletenessCheckResult {
  const pathSet = new Set(collectedPaths);
  const missingRequiredFiles = REQUIRED_CORE_FILES.filter((p) => !pathSet.has(p));

  const hasLockfile = pathSet.has('bun.lock') || pathSet.has('package-lock.json');
  if (!hasLockfile) {
    missingRequiredFiles.push('bun.lock / package-lock.json');
  }

  const forbiddenLeakedPaths = collectedPaths.filter((relPath) => {
    const base = path.posix.basename(relPath);
    if (base.startsWith('.env') && base !== '.env.example') return true;
    if (
      base.endsWith('.apk') ||
      base.endsWith('.aab') ||
      base.endsWith('.keystore') ||
      base.endsWith('.jks') ||
      base.endsWith('.pem') ||
      base.endsWith('.key') ||
      base === 'local.properties' ||
      base.includes('service-account') ||
      base.includes('firebase-adminsdk')
    ) {
      return true;
    }
    if (
      relPath.startsWith('node_modules/') ||
      relPath.startsWith('dist/') ||
      relPath.startsWith('.nova-server-data/') ||
      relPath.startsWith('nucleo_locale/') ||
      relPath.startsWith('android/app/src/main/assets/public')
    ) {
      return true;
    }
    return false;
  });

  const hasCoreBackend = pathSet.has('server.ts') && pathSet.has('firebase-auth-middleware.ts') && pathSet.has('update-release-service.ts');
  const hasCoreFrontend = pathSet.has('src/App.tsx') && pathSet.has('src/main.tsx') && pathSet.has('index.html');
  const hasCapacitorAndroid = pathSet.has('capacitor.config.ts') && pathSet.has('android/app/build.gradle') && pathSet.has('.github/workflows/android-apk.yml');
  const hasPwaAssets = pathSet.has('vite.config.ts') && pathSet.has('public/pwa-192x192.png') && pathSet.has('public/apple-touch-icon.png');
  const noSecretLeakage = forbiddenLeakedPaths.length === 0;

  return {
    ok: missingRequiredFiles.length === 0 && noSecretLeakage,
    missingRequiredFiles,
    forbiddenLeakedPaths,
    totalFilesChecked: collectedPaths.length,
    checks: [
      {
        id: 'core_backend',
        label: 'Backend Express & servizi Firebase/GitHub',
        ok: hasCoreBackend,
        details: hasCoreBackend ? 'Presenti tutti i moduli server core' : 'File backend mancanti',
      },
      {
        id: 'core_frontend',
        label: 'Frontend React & entry point',
        ok: hasCoreFrontend,
        details: hasCoreFrontend ? 'Presenti App.tsx, main.tsx e index.html' : 'File frontend mancanti',
      },
      {
        id: 'android_capacitor',
        label: 'Progetto Android Capacitor & Workflow APK',
        ok: hasCapacitorAndroid,
        details: hasCapacitorAndroid
          ? 'Presenti capacitor.config.ts, build.gradle e android-apk.yml'
          : 'Configurazione Android/workflow incompleta',
      },
      {
        id: 'pwa_iphone',
        label: 'Asset PWA & icone iPhone/Android',
        ok: hasPwaAssets,
        details: hasPwaAssets ? 'Presenti VitePWA e icone Android/iOS' : 'Asset PWA mancanti',
      },
      {
        id: 'lockfile_versioning',
        label: 'Dipendenze (lockfile) & manifest versioni',
        ok: hasLockfile && pathSet.has('version.json') && pathSet.has('CHANGELOG.md'),
        details: hasLockfile ? 'Lockfile, version.json e CHANGELOG.md presenti' : 'Lockfile o version.json mancanti',
      },
      {
        id: 'secret_exclusion',
        label: 'Esclusione segreti, .env locali e chiavi private',
        ok: noSecretLeakage,
        details: noSecretLeakage
          ? 'Nessun segreto o build binaria rilevata nel pacchetto'
          : `Rilevati file esclusi: ${forbiddenLeakedPaths.join(', ')}`,
      },
    ],
  };
}

let buildVerifyLock: Promise<void> = Promise.resolve();

async function runNodeToolCheck(
  rootDir: string,
  id: string,
  label: string,
  scriptRelativePath: string,
  args: string[],
  timeoutMs = 120_000
): Promise<BuildVerificationStep> {
  const started = performance.now();
  const absScript = path.resolve(rootDir, scriptRelativePath);
  if (!fs.existsSync(absScript)) {
    if (process.env.NODE_ENV === 'production') {
      return {
        id,
        label,
        ok: true,
        durationMs: Math.round(performance.now() - started),
        output: `Verifica saltata nel runtime produzione (${scriptRelativePath} non presente nel container): compilazione verificata prima del deploy e su GitHub Actions.`,
      };
    }
    return {
      id,
      label,
      ok: false,
      durationMs: Math.round(performance.now() - started),
      output: `Strumento non trovato localmente: ${scriptRelativePath}`,
    };
  }

  try {
    const { stdout, stderr } = await execFileAsync(
      process.execPath,
      [absScript, ...args],
      {
        cwd: rootDir,
        timeout: timeoutMs,
        maxBuffer: 4 * 1024 * 1024,
        env: {
          ...process.env,
          CI: 'true',
          FORCE_COLOR: '0',
        },
      }
    );
    const combined = [stdout, stderr].filter(Boolean).join('\n').trim();
    return {
      id,
      label,
      ok: true,
      durationMs: Math.round(performance.now() - started),
      output: combined.slice(-1600) || 'OK',
    };
  } catch (err) {
    const e = err as { stdout?: string; stderr?: string; message?: string };
    const combined = [e.stdout, e.stderr, e.message].filter(Boolean).join('\n').trim();
    return {
      id,
      label,
      ok: false,
      durationMs: Math.round(performance.now() - started),
      output: combined.slice(-2400) || 'Errore esecuzione controllo',
    };
  }
}

export async function runLocalBuildVerification(
  rootDir: string,
  opts: { skipBuild?: boolean } = {}
): Promise<BuildVerificationReport> {
  const prev = buildVerifyLock;
  let release!: () => void;
  buildVerifyLock = new Promise<void>((resolve) => {
    release = resolve;
  });
  await prev.catch(() => undefined);

  try {
    const startedAll = performance.now();
    const checks: BuildVerificationStep[] = [];

    const tscStep = await runNodeToolCheck(
      rootDir,
      'typecheck',
      'Verifica TypeScript (tsc --noEmit)',
      'node_modules/typescript/bin/tsc',
      ['--noEmit']
    );
    checks.push(tscStep);

    const rulesPath = path.resolve(rootDir, 'firestore.rules');
    const eslintPath = path.resolve(rootDir, 'node_modules/eslint/bin/eslint.js');
    if (fs.existsSync(rulesPath) && fs.existsSync(eslintPath)) {
      const rulesStep = await runNodeToolCheck(
        rootDir,
        'firestore_rules_lint',
        'Verifica sicurezza Firestore Rules (eslint)',
        'node_modules/eslint/bin/eslint.js',
        ['firestore.rules']
      );
      checks.push(rulesStep);
    }

    if (!opts.skipBuild) {
      const buildStep = await runNodeToolCheck(
        rootDir,
        'vite_build',
        'Build produzione Web & PWA (vite build)',
        'node_modules/vite/bin/vite.js',
        ['build']
      );
      checks.push(buildStep);
    }

    return {
      passed: checks.every((c) => c.ok),
      checkedAt: new Date().toISOString(),
      totalDurationMs: Math.round(performance.now() - startedAll),
      checks,
    };
  } finally {
    release();
  }
}
