import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FileCode2,
  GitBranch,
  GitCommit,
  Globe,
  History,
  Loader2,
  PackageCheck,
  RefreshCw,
  Rocket,
  Send,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  UploadCloud,
  X,
} from 'lucide-react';
import { doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { OperationType, auth, db, handleFirestoreError } from '../firebase';
import { authorizedFetch } from '../utils/authFetch';
import { apiUrl } from '../utils/platform';
import { trackFirestoreQuotaOp } from '../utils/firebaseQuotaTracker';
import { formatCloudBytes } from '../utils/cloudWeight';
import type { ApprovedUpdateRelease } from '../hooks/useAppUpdates';

type VersionBumpKind = 'keep' | 'patch' | 'minor' | 'major' | 'custom';

interface VersionHistoryEntry {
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

interface VersionManifestData {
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

interface CompletenessCheckData {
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

interface BuildVerificationReportData {
  passed: boolean;
  checkedAt: string;
  totalDurationMs: number;
  checks: Array<{
    id: string;
    label: string;
    ok: boolean;
    durationMs: number;
    output: string;
  }>;
}

interface GithubDiffData {
  ok: boolean;
  repo: string;
  repoUrl: string;
  defaultBranch: string;
  isPrivate: boolean;
  authAvailable: boolean;
  remoteReachable: boolean;
  remoteHeadSha: string | null;
  remoteCommitMessage: string | null;
  remoteCommitDate: string | null;
  remoteVersionName: string | null;
  remoteVersionCode: number | null;
  remoteDiverged: boolean;
  localTotalFiles: number;
  addedPaths: string[];
  modifiedPaths: string[];
  deletedPaths: string[];
  unchangedCount: number;
  error: string | null;
}

interface PreflightResponseData {
  ok: boolean;
  versionManifest: VersionManifestData;
  completeness: CompletenessCheckData;
  buildVerification: BuildVerificationReportData | null;
  diff: GithubDiffData | null;
  targetRepo: string | null;
  hasGithubAuth: boolean;
  canPublishPackage: boolean;
}

interface PublishPackageSuccessData {
  ok: true;
  versionManifest: VersionManifestData;
  buildVerification: BuildVerificationReportData | null;
  githubPush: {
    fullName: string;
    repoUrl: string;
    actionsUrl: string;
    releasesUrl: string;
    defaultBranch: string;
    commitSha: string | null;
    commitUrl: string | null;
    tagName: string | null;
    uploadedFilesCount: number;
    totalFilesCount: number;
    skippedNoChanges: boolean;
    buildTriggered: boolean;
    buildVariant: 'release' | 'debug';
  };
}

interface CandidateRelease {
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
  buildStatus: 'idle' | 'building' | 'verified_candidate' | 'published' | 'error';
  workflowStatus: string | null;
  workflowConclusion: string | null;
  workflowRunUrl: string | null;
  preparedAt: string;
}

interface ManagerUpdatesStateResponse {
  ok: boolean;
  githubRepo: string | null;
  directApkUrl: string | null;
  candidate: CandidateRelease | null;
  approvedRelease: ApprovedUpdateRelease | null;
  latestWorkflowRun: {
    status: string | null;
    conclusion: string | null;
    htmlUrl: string | null;
    updatedAt: string | null;
  } | null;
  hasGoogleServicesJson: boolean;
  hasGithubReleaseToken: boolean;
  hasGithubSyncAuth?: boolean;
  registeredDevicesCount: number;
  androidDevicesWithFcmCount: number;
  versionManifest?: VersionManifestData;
  completeness?: CompletenessCheckData;
}

interface ManagerUpdatePanelProps {
  managerEmail: string | null;
  managerUid: string;
  githubSessionToken?: string | null;
  onApprovedReleasePublished?: () => Promise<void>;
}

function previewNextVersion(
  currentName: string,
  currentCode: number,
  bump: VersionBumpKind,
  customVersion: string,
  customCodeInput: string
): { versionName: string; versionCode: number; valid: boolean } {
  const cleanCurrent = /^\d+\.\d+\.\d+/.test(currentName) ? currentName : '1.1.0';
  const parts = cleanCurrent.match(/^(\d+)\.(\d+)\.(\d+)/);
  const maj = Number(parts?.[1] || 1);
  const min = Number(parts?.[2] || 0);
  const pat = Number(parts?.[3] || 0);

  let nextName = cleanCurrent;
  let valid = true;

  if (bump === 'patch') nextName = `${maj}.${min}.${pat + 1}`;
  else if (bump === 'minor') nextName = `${maj}.${min + 1}.0`;
  else if (bump === 'major') nextName = `${maj + 1}.0.0`;
  else if (bump === 'custom') {
    const trimmed = customVersion.trim();
    valid = /^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(trimmed);
    nextName = valid ? trimmed : trimmed || cleanCurrent;
  }

  const parsedCustomCode = Number(customCodeInput.trim());
  let nextCode = currentCode;
  if (customCodeInput.trim() && Number.isInteger(parsedCustomCode) && parsedCustomCode >= 1) {
    nextCode = parsedCustomCode;
    if (parsedCustomCode < currentCode) valid = false;
  } else if (bump !== 'keep' || nextName !== cleanCurrent) {
    nextCode = currentCode + 1;
  }

  return { versionName: nextName, versionCode: nextCode, valid };
}

export const ManagerUpdatePanel: React.FC<ManagerUpdatePanelProps> = ({
  managerEmail,
  managerUid,
  githubSessionToken = null,
  onApprovedReleasePublished,
}) => {
  const [state, setState] = useState<ManagerUpdatesStateResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [repoInput, setRepoInput] = useState('');
  const [changelogDraft, setChangelogDraft] = useState('');
  const [savingConfig, setSavingConfig] = useState(false);

  // Permanent CARICA AGGIORNAMENTO state
  const [bumpKind, setBumpKind] = useState<VersionBumpKind>('patch');
  const [customVersionInput, setCustomVersionInput] = useState('');
  const [customCodeInput, setCustomCodeInput] = useState('');
  const [packageNotesDraft, setPackageNotesDraft] = useState('');
  const [runChecks, setRunChecks] = useState(true);
  const [triggerAndroidBuild, setTriggerAndroidBuild] = useState(true);
  const [buildAab, setBuildAab] = useState(false);
  const [createTag, setCreateTag] = useState(true);
  const [confirmOverwriteRemote, setConfirmOverwriteRemote] = useState(false);

  const [preflightLoading, setPreflightLoading] = useState(false);
  const [preflight, setPreflight] = useState<PreflightResponseData | null>(null);
  const [showDiffPaths, setShowDiffPaths] = useState(false);
  const [showBuildOutput, setShowBuildOutput] = useState(false);

  const [publishPackageModalOpen, setPublishPackageModalOpen] = useState(false);
  const [publishingPackage, setPublishingPackage] = useState(false);
  const [lastPackageResult, setLastPackageResult] = useState<PublishPackageSuccessData | null>(null);
  const [packageErrorReport, setPackageErrorReport] = useState<{
    message: string;
    buildVerification?: BuildVerificationReportData | null;
  } | null>(null);

  // Phase A / B APK release state
  const [preparing, setPreparing] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [confirmDialogOpen, setConfirmDialogOpen] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const buildAuthHeaders = useCallback(
    (withJson = false): Record<string, string> => {
      const headers: Record<string, string> = {};
      if (withJson) headers['Content-Type'] = 'application/json';
      if (githubSessionToken) headers['X-GitHub-Session'] = githubSessionToken;
      return headers;
    },
    [githubSessionToken]
  );

  const loadAdminState = useCallback(async () => {
    setLoading(true);
    try {
      const resp = await authorizedFetch(apiUrl('/api/admin/updates/state'), {
        cache: 'no-store',
        headers: buildAuthHeaders(false),
      });
      if (!resp.ok) {
        const err = (await resp.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error || 'Impossibile leggere lo stato Manager degli aggiornamenti.');
      }
      const data = (await resp.json()) as ManagerUpdatesStateResponse;
      setState(data);
      if (data.githubRepo) setRepoInput(data.githubRepo);
      if (data.candidate?.changelog) setChangelogDraft(data.candidate.changelog);
      if (
        !packageNotesDraft &&
        data.versionManifest?.pendingChanges &&
        data.versionManifest.pendingChanges.length > 0
      ) {
        setPackageNotesDraft(
          data.versionManifest.pendingChanges.map((item) => `- ${item}`).join('\n')
        );
      }
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Errore caricamento pannello Manager.',
      });
    } finally {
      setLoading(false);
    }
  }, [buildAuthHeaders, packageNotesDraft]);

  useEffect(() => {
    void loadAdminState();
  }, [loadAdminState]);

  const manifest = state?.versionManifest || null;
  const currentVersionName = manifest?.versionName || '1.1.0';
  const currentVersionCode = manifest?.versionCode || 2;

  const targetPreview = useMemo(
    () =>
      previewNextVersion(
        currentVersionName,
        currentVersionCode,
        bumpKind,
        customVersionInput,
        customCodeInput
      ),
    [currentVersionName, currentVersionCode, bumpKind, customVersionInput, customCodeInput]
  );

  const syncWorkspaceToFirestore = async (
    githubRepo: string | null,
    candidate: CandidateRelease | null,
    buildStatus: 'idle' | 'building' | 'verified_candidate' | 'published' | 'error'
  ) => {
    if (!auth.currentUser) return;
    const ref = doc(db, 'adminMeta', 'releaseWorkspace');
    try {
      const existing = await getDoc(ref);
      trackFirestoreQuotaOp('adminMeta', 'read', 1);
      const baseFields = {
        ...(githubRepo ? { githubRepo } : {}),
        ...(candidate
          ? {
              candidateVersionName: candidate.versionName,
              candidateVersionCode: candidate.versionCode,
              candidateApkUrl: candidate.apkUrl,
              candidateSha256: candidate.sha256,
              candidateAssetName: candidate.assetName,
              candidateSizeBytes: candidate.sizeBytes,
              candidateChangelog: candidate.changelog,
            }
          : {}),
        buildStatus,
        updatedByUid: auth.currentUser.uid,
        updatedAt: serverTimestamp(),
      };
      if (existing.exists()) {
        await updateDoc(ref, baseFields);
      } else {
        await setDoc(ref, {
          ...baseFields,
          createdAt: serverTimestamp(),
        });
      }
      trackFirestoreQuotaOp('adminMeta', 'write', 1);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'adminMeta/releaseWorkspace');
    }
  };

  const syncApprovedToFirestore = async (approved: ApprovedUpdateRelease) => {
    if (!auth.currentUser) return;
    const ref = doc(db, 'appMeta', 'approvedRelease');
    try {
      const existing = await getDoc(ref);
      trackFirestoreQuotaOp('appMeta', 'read', 1);
      const payload = {
        versionName: approved.versionName,
        versionCode: approved.versionCode,
        changelog: approved.changelog,
        apkUrl: approved.apkUrl,
        sha256: approved.sha256,
        sizeBytes: approved.sizeBytes || 0,
        assetName: approved.assetName,
        ...(approved.sourceRepo ? { sourceRepo: approved.sourceRepo } : {}),
        approvedByUid: auth.currentUser.uid,
        publishedAt: approved.publishedAt,
        updatedAt: serverTimestamp(),
      };
      if (existing.exists()) {
        await updateDoc(ref, payload);
      } else {
        await setDoc(ref, {
          ...payload,
          createdAt: serverTimestamp(),
        });
      }
      trackFirestoreQuotaOp('appMeta', 'write', 1);
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, 'appMeta/approvedRelease');
    }
  };

  const handleSaveCentralRepo = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingConfig(true);
    setFeedback(null);
    try {
      const resp = await authorizedFetch(apiUrl('/api/admin/updates/config'), {
        method: 'POST',
        headers: buildAuthHeaders(true),
        body: JSON.stringify({ githubRepo: repoInput.trim() }),
      });
      const data = (await resp.json()) as { ok?: boolean; githubRepo?: string; error?: string };
      if (!resp.ok || !data.ok) {
        throw new Error(data.error || 'Impossibile salvare il repository centrale.');
      }
      await syncWorkspaceToFirestore(
        data.githubRepo || null,
        state?.candidate || null,
        state?.candidate?.buildStatus || 'idle'
      ).catch(() => {});
      setFeedback({
        type: 'ok',
        text: `Repository centrale collegato: ${data.githubRepo || 'rimosso'}. Ora visibile su tutti i dispositivi.`,
      });
      await loadAdminState();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Errore salvataggio configurazione.',
      });
    } finally {
      setSavingConfig(false);
    }
  };

  const handleRunPreflight = async () => {
    setPreflightLoading(true);
    setPackageErrorReport(null);
    setFeedback(null);
    setConfirmOverwriteRemote(false);
    try {
      const resp = await authorizedFetch(apiUrl('/api/admin/updates/preflight'), {
        method: 'POST',
        headers: buildAuthHeaders(true),
        body: JSON.stringify({
          githubRepo: repoInput.trim() || undefined,
          runChecks,
        }),
      });
      const data = (await resp.json()) as PreflightResponseData & { error?: string };
      if (!resp.ok || !data.ok) {
        throw new Error(data.error || 'Pre-check progetto e GitHub non riuscito.');
      }
      setPreflight(data);
      if (data.buildVerification && !data.buildVerification.passed) {
        setShowBuildOutput(true);
      }
    } catch (err) {
      setPackageErrorReport({
        message: err instanceof Error ? err.message : 'Errore durante la verifica pre-pubblicazione.',
      });
    } finally {
      setPreflightLoading(false);
    }
  };

  const handleConfirmPublishPackage = async () => {
    if (!targetPreview.valid) {
      setPackageErrorReport({
        message: 'Controlla la versione personalizzata o il versionCode prima di procedere.',
      });
      return;
    }

    setPublishingPackage(true);
    setPackageErrorReport(null);
    setFeedback(null);

    try {
      const parsedCode = Number(customCodeInput.trim());
      const resp = await authorizedFetch(apiUrl('/api/admin/updates/publish-package'), {
        method: 'POST',
        headers: buildAuthHeaders(true),
        body: JSON.stringify({
          githubRepo: repoInput.trim() || undefined,
          bumpKind,
          customVersion: bumpKind === 'custom' ? customVersionInput.trim() : undefined,
          versionCodeOverride:
            customCodeInput.trim() && Number.isInteger(parsedCode) && parsedCode >= 1
              ? parsedCode
              : undefined,
          changelogNotes: packageNotesDraft.trim(),
          runChecks,
          triggerAndroidBuild,
          buildAab: triggerAndroidBuild && buildAab,
          createTag,
          expectedRemoteHeadSha: preflight?.diff?.remoteHeadSha || undefined,
          confirmOverwriteRemote,
        }),
      });

      const data = (await resp.json()) as Partial<PublishPackageSuccessData> & {
        ok?: boolean;
        stage?: string;
        error?: string;
        buildVerification?: BuildVerificationReportData | null;
        diff?: GithubDiffData | null;
      };

      if (!resp.ok || !data.ok || !data.githubPush) {
        if (data.diff) {
          setPreflight((prev) => (prev ? { ...prev, diff: data.diff || prev.diff } : prev));
        }
        if (data.buildVerification) {
          setShowBuildOutput(true);
        }
        setPublishPackageModalOpen(false);
        setPackageErrorReport({
          message: data.error || 'Caricamento aggiornamento non riuscito.',
          buildVerification: data.buildVerification || null,
        });
        return;
      }

      const successPayload = data as PublishPackageSuccessData;
      setLastPackageResult(successPayload);
      setPublishPackageModalOpen(false);
      setPackageNotesDraft('');
      setCustomVersionInput('');
      setCustomCodeInput('');
      setConfirmOverwriteRemote(false);
      setFeedback({
        type: 'ok',
        text: `Aggiornamento v${successPayload.versionManifest.versionName} (build ${successPayload.versionManifest.versionCode}) caricato su GitHub (${successPayload.githubPush.uploadedFilesCount} file modificati, ${successPayload.githubPush.totalFilesCount} totali) e pubblicato per Web/PWA.`,
      });
      await loadAdminState();
      if (onApprovedReleasePublished) {
        await onApprovedReleasePublished();
      }
    } catch (err) {
      setPublishPackageModalOpen(false);
      setPackageErrorReport({
        message:
          err instanceof Error
            ? err.message
            : 'Errore di rete durante il caricamento dell’aggiornamento.',
      });
    } finally {
      setPublishingPackage(false);
    }
  };

  const handlePrepareCandidate = async () => {
    setPreparing(true);
    setFeedback(null);
    try {
      const resp = await authorizedFetch(apiUrl('/api/admin/updates/prepare'), {
        method: 'POST',
        headers: buildAuthHeaders(true),
        body: JSON.stringify({
          githubRepo: repoInput.trim() || undefined,
          changelog: changelogDraft.trim() || undefined,
        }),
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        candidate?: CandidateRelease;
        message?: string;
        error?: string;
      };
      if (!resp.ok || !data.ok || !data.candidate) {
        throw new Error(data.error || 'Verifica della build candidata non riuscita.');
      }
      setChangelogDraft(data.candidate.changelog);
      await syncWorkspaceToFirestore(
        data.candidate.sourceRepo,
        data.candidate,
        'verified_candidate'
      ).catch(() => {});
      setFeedback({
        type: 'ok',
        text:
          data.message ||
          `Build v${data.candidate.versionName} verificata (SHA-256 pronto). Nessuna pubblicazione automatica eseguita.`,
      });
      await loadAdminState();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Errore durante la preparazione build.',
      });
    } finally {
      setPreparing(false);
    }
  };

  const handleConfirmPublishToUsers = async () => {
    if (!state?.candidate) return;
    setPublishing(true);
    setFeedback(null);
    try {
      const resp = await authorizedFetch(apiUrl('/api/admin/updates/publish'), {
        method: 'POST',
        headers: buildAuthHeaders(true),
        body: JSON.stringify({
          expectedSha256: state.candidate.sha256,
          expectedVersionCode: state.candidate.versionCode,
          changelog: changelogDraft.trim() || state.candidate.changelog,
        }),
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        approvedRelease?: ApprovedUpdateRelease;
        fcmReport?: { note?: string };
        error?: string;
      };
      if (!resp.ok || !data.ok || !data.approvedRelease) {
        throw new Error(data.error || 'Pubblicazione dell’aggiornamento non riuscita.');
      }

      await syncApprovedToFirestore(data.approvedRelease);
      await syncWorkspaceToFirestore(
        data.approvedRelease.sourceRepo || null,
        { ...state.candidate, buildStatus: 'published' },
        'published'
      ).catch(() => {});

      setConfirmDialogOpen(false);
      setFeedback({
        type: 'ok',
        text: `Aggiornamento v${data.approvedRelease.versionName} (build ${data.approvedRelease.versionCode}) inviato agli utenti. ${data.fcmReport?.note || ''}`.trim(),
      });
      await loadAdminState();
      if (onApprovedReleasePublished) {
        await onApprovedReleasePublished();
      }
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Errore durante la conferma invio aggiornamento.',
      });
    } finally {
      setPublishing(false);
    }
  };

  const candidate = state?.candidate || null;
  const approved = state?.approvedRelease || null;
  const diff = preflight?.diff || null;
  const completeness = preflight?.completeness || state?.completeness || null;
  const hasGithubAuth = Boolean(preflight?.hasGithubAuth ?? state?.hasGithubSyncAuth);
  const diffPendingCount =
    (diff?.addedPaths.length || 0) +
    (diff?.modifiedPaths.length || 0) +
    (diff?.deletedPaths.length || 0);
  const conflictBlocked = Boolean(diff?.remoteDiverged && !confirmOverwriteRemote);

  return (
    <section className="rounded-2xl border border-[#4F6DF5]/35 bg-[#121826] p-5 sm:p-7 space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-[#4F6DF5]/15 text-[#8CA4FF] shrink-0">
            <ShieldCheck className="h-5 w-5" />
          </span>
          <div>
            <p className="text-xs font-semibold uppercase tracking-wider text-[#8CA4FF]">
              AREA RISERVATA MANAGER · RELEASE & GITHUB SYNC
            </p>
            <h2 className="mt-0.5 text-lg sm:text-xl font-semibold text-[#EDF1FA]">
              Gestione Versioni, GitHub & Distribuzione iPhone / Android
            </h2>
            <p className="mt-0.5 text-xs text-[#9BAAC4]">
              Manager:{' '}
              <span className="font-mono text-[#CBD5E1]">{managerEmail || managerUid}</span> ·
              Dispositivi registrati:{' '}
              <span className="tabular-nums">{state?.registeredDevicesCount || 0}</span>
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={loading}
          onClick={() => void loadAdminState()}
          className="self-start sm:self-auto inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-white/12 bg-[#161E31] px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:bg-[#1E2942] cursor-pointer"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Aggiorna stato</span>
        </button>
      </div>

      {/* Live 4-Card Version Status Dashboard */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3">
        <div className="rounded-xl border border-white/10 bg-[#0E1420] p-3.5 space-y-1">
          <div className="flex items-center justify-between text-[11px] text-[#9BAAC4]">
            <span>Versione Corrente (Dev)</span>
            <PackageCheck className="h-3.5 w-3.5 text-[#8CA4FF]" />
          </div>
          <p className="font-mono text-base font-semibold text-[#EDF1FA]">
            v{currentVersionName}{' '}
            <span className="text-xs font-normal text-[#9BAAC4]">(b{currentVersionCode})</span>
          </p>
          <p className="text-[11px] text-[#7D8DA8]">
            {manifest?.pendingChanges && manifest.pendingChanges.length > 0
              ? `${manifest.pendingChanges.length} modifiche raccolte in attesa`
              : 'Pronto per nuova release'}
          </p>
        </div>

        <div className="rounded-xl border border-white/10 bg-[#0E1420] p-3.5 space-y-1">
          <div className="flex items-center justify-between text-[11px] text-[#9BAAC4]">
            <span>GitHub Repository Sync</span>
            <GitCommit className="h-3.5 w-3.5 text-emerald-400" />
          </div>
          <p className="font-mono text-base font-semibold text-[#EDF1FA] truncate">
            {manifest?.lastSyncedGithubVersion
              ? `v${manifest.lastSyncedGithubVersion}`
              : diff?.remoteVersionName
                ? `v${diff.remoteVersionName}`
                : 'Da sincronizzare'}
          </p>
          <p className="text-[11px] text-[#7D8DA8] font-mono truncate">
            {manifest?.lastSyncedGithubCommitSha
              ? `Commit ${manifest.lastSyncedGithubCommitSha.slice(0, 7)} (${manifest.lastSyncedGithubBranch || 'main'})`
              : diff?.remoteHeadSha
                ? `HEAD ${diff.remoteHeadSha.slice(0, 7)} (${diff.defaultBranch})`
                : state?.githubRepo || 'Nessun commit registrato'}
          </p>
        </div>

        <div className="rounded-xl border border-white/10 bg-[#0E1420] p-3.5 space-y-1">
          <div className="flex items-center justify-between text-[11px] text-[#9BAAC4]">
            <span>Web / PWA Live (iPhone & Chrome)</span>
            <Globe className="h-3.5 w-3.5 text-sky-400" />
          </div>
          <p className="font-mono text-base font-semibold text-[#EDF1FA]">
            v{manifest?.lastPublishedWebVersion || currentVersionName}{' '}
            <span className="text-xs font-normal text-[#9BAAC4]">
              (b{manifest?.lastPublishedWebCode || currentVersionCode})
            </span>
          </p>
          <p className="text-[11px] text-[#7D8DA8]">
            {manifest?.lastPublishedWebAt
              ? `Aggiornato ${new Date(manifest.lastPublishedWebAt).toLocaleDateString('it-IT')}`
              : 'Servizio Web attivo'}
          </p>
        </div>

        <div className="rounded-xl border border-white/10 bg-[#0E1420] p-3.5 space-y-1">
          <div className="flex items-center justify-between text-[11px] text-[#9BAAC4]">
            <span>APK Android Approvato</span>
            <Smartphone className="h-3.5 w-3.5 text-emerald-400" />
          </div>
          <p className="font-mono text-base font-semibold text-[#EDF1FA]">
            {approved ? `v${approved.versionName}` : 'Nessuno attivo'}
          </p>
          <p className="text-[11px] text-[#7D8DA8]">
            {approved
              ? `Build ${approved.versionCode} · ${formatCloudBytes(approved.sizeBytes || 0)}`
              : 'Usa Fase A e B dopo GitHub Action'}
          </p>
        </div>
      </div>

      {feedback && (
        <div
          className={`flex items-start gap-2 rounded-xl border px-3.5 py-3 text-xs ${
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

      {/* Diagnostics Warning for Push FCM & GitHub Token */}
      {state && !state.hasGoogleServicesJson && (
        <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/25 bg-amber-950/15 px-3.5 py-3 text-xs text-amber-100/90 leading-relaxed">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
          <span>
            <strong>Notifiche push FCM a app chiusa non ancora attive:</strong> manca{' '}
            <code className="font-mono">android/app/google-services.json</code>. Il rilevamento su
            apertura app, ritorno in primo piano, Firestore live e pulsante verde{' '}
            <strong>AGGIORNAMENTO</strong> è già attivo.
          </span>
        </div>
      )}

      {/* Central GitHub Repo Config */}
      <form
        onSubmit={(e) => void handleSaveCentralRepo(e)}
        className="rounded-xl border border-white/10 bg-[#0E1420] p-4 space-y-3"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label htmlFor="manager-central-repo" className="text-xs font-semibold text-[#EDF1FA]">
            Repository GitHub ufficiale (`proprietario/Aggiornamento-`)
          </label>
          {state?.latestWorkflowRun?.htmlUrl && (
            <a
              href={state.latestWorkflowRun.htmlUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[11px] font-medium text-[#8CA4FF] hover:underline"
            >
              <span>
                Ultima GitHub Action: {state.latestWorkflowRun.conclusion || state.latestWorkflowRun.status || 'stato'}
              </span>
              <ExternalLink className="h-3 w-3" />
            </a>
          )}
        </div>
        <div className="flex flex-col sm:flex-row gap-2.5">
          <input
            id="manager-central-repo"
            type="text"
            value={repoInput}
            onChange={(e) => setRepoInput(e.target.value)}
            placeholder="es. darksilv3rmarvel-arch/Aggiornamento-"
            className="min-h-[42px] flex-1 rounded-xl border border-white/12 bg-[#121826] px-3.5 py-2 text-xs text-[#EDF1FA] placeholder:text-[#64748B] focus:border-[#4F6DF5] focus:outline-none"
          />
          <button
            type="submit"
            disabled={savingConfig}
            className="min-h-[42px] rounded-xl border border-white/12 bg-[#161E31] px-4 py-2 text-xs font-semibold text-[#EDF1FA] hover:bg-[#1E2942] transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
          >
            {savingConfig ? 'Salvataggio...' : 'Salva repository'}
          </button>
        </div>
      </form>

      {/* PERMANENT CARICA AGGIORNAMENTO WORKFLOW */}
      <div className="rounded-2xl border border-emerald-500/35 bg-[#0E1420] p-5 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 border-b border-white/10 pb-4">
          <div className="flex items-start gap-3">
            <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-300 shrink-0">
              <UploadCloud className="h-5 w-5" />
            </span>
            <div>
              <span className="text-[11px] font-semibold uppercase tracking-wider text-emerald-300">
                SISTEMA PERMANENTE DI RILASCIO & SINCRONIZZAZIONE GITHUB
              </span>
              <h3 className="text-base font-semibold text-[#EDF1FA]">
                CARICA AGGIORNAMENTO (AI Studio → GitHub → Web/PWA iPhone + APK Android)
              </h3>
              <p className="mt-0.5 text-xs text-[#9BAAC4]">
                Raccoglie tutto il progetto completo, verifica TypeScript/Build, aggiorna versionamento e changelog, esegue commit & push su GitHub e avvia la compilazione Android.
              </p>
            </div>
          </div>

          <div className="rounded-xl border border-white/10 bg-[#121826] px-3.5 py-2 text-xs shrink-0">
            <span className="text-[#9BAAC4]">Prossima release: </span>
            <span className="font-mono font-semibold text-emerald-300">
              v{targetPreview.versionName} (build {targetPreview.versionCode})
            </span>
          </div>
        </div>

        {!hasGithubAuth && (
          <div className="rounded-xl border border-amber-500/35 bg-amber-950/20 px-3.5 py-3 text-xs text-amber-100 space-y-2.5">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
              <span>
                <strong>Autorizzazione GitHub non rilevata:</strong> crea il token su GitHub, poi
                apri <strong>Google AI Studio → Settings → Secrets</strong>, salva il secret con nome{' '}
                <code className="font-mono">GITHUB_SYNC_TOKEN</code> e ricarica la sessione di AI
                Studio (oppure collega OAuth in «Collegamento account GitHub» qui sotto).
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2 pl-6">
              <a
                href="https://github.com/settings/personal-access-tokens/new?name=nova-android-sync&description=NOVA+AI+Android+Sync+and+APK+Build"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-[#4F6DF5] px-3 py-1 font-semibold text-white hover:bg-[#5F7BFF]"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                <span>1. Crea Token su GitHub</span>
              </a>
              <a
                href="https://aistudio.google.com/"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-amber-400/40 bg-amber-500/15 px-3 py-1 font-semibold text-amber-100 hover:bg-amber-500/25"
              >
                <ExternalLink className="h-3.5 w-3.5 text-amber-300" />
                <span>2. Apri Google AI Studio (Settings → Secrets)</span>
              </a>
            </div>
          </div>
        )}

        {/* Version Bump & Options Grid */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-5 space-y-3">
            <p className="text-xs font-semibold text-[#EDF1FA]">1. Incremento Versione</p>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {(
                [
                  { id: 'patch', label: 'Patch (+0.0.1)' },
                  { id: 'minor', label: 'Minor (+0.1.0)' },
                  { id: 'major', label: 'Major (+1.0.0)' },
                  { id: 'keep', label: 'Mantieni' },
                  { id: 'custom', label: 'Personalizzata' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setBumpKind(opt.id)}
                  className={`min-h-[38px] rounded-xl border px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer ${
                    bumpKind === opt.id
                      ? 'border-emerald-400/60 bg-emerald-500/20 text-emerald-200'
                      : 'border-white/10 bg-[#121826] text-[#CBD5E1] hover:border-white/25'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {bumpKind === 'custom' && (
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] text-[#9BAAC4] mb-1">
                    Versione SemVer
                  </label>
                  <input
                    type="text"
                    value={customVersionInput}
                    onChange={(e) => setCustomVersionInput(e.target.value)}
                    placeholder="es. 1.2.0"
                    className="min-h-[38px] w-full rounded-xl border border-white/12 bg-[#121826] px-3 text-xs font-mono text-[#EDF1FA]"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-[#9BAAC4] mb-1">
                    versionCode (opz.)
                  </label>
                  <input
                    type="number"
                    min={currentVersionCode}
                    value={customCodeInput}
                    onChange={(e) => setCustomCodeInput(e.target.value)}
                    placeholder={String(currentVersionCode + 1)}
                    className="min-h-[38px] w-full rounded-xl border border-white/12 bg-[#121826] px-3 text-xs font-mono text-[#EDF1FA]"
                  />
                </div>
              </div>
            )}

            <div className="space-y-2 pt-1 text-xs text-[#CBD5E1]">
              <label className="flex items-start gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={runChecks}
                  onChange={(e) => setRunChecks(e.target.checked)}
                  className="mt-0.5 rounded border-white/20 bg-[#121826]"
                />
                <span>Verifica TypeScript, Rules & Build Vite prima del push</span>
              </label>

              <label className="flex items-start gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={triggerAndroidBuild}
                  onChange={(e) => setTriggerAndroidBuild(e.target.checked)}
                  className="mt-0.5 rounded border-white/20 bg-[#121826]"
                />
                <span>Avvia compilazione APK Android su GitHub Actions</span>
              </label>

              {triggerAndroidBuild && (
                <label className="flex items-start gap-2 pl-5 cursor-pointer text-[#9BAAC4]">
                  <input
                    type="checkbox"
                    checked={buildAab}
                    onChange={(e) => setBuildAab(e.target.checked)}
                    className="mt-0.5 rounded border-white/20 bg-[#121826]"
                  />
                  <span>Genera anche pacchetto AAB (solo con firma release)</span>
                </label>
              )}

              <label className="flex items-start gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={createTag}
                  onChange={(e) => setCreateTag(e.target.checked)}
                  className="mt-0.5 rounded border-white/20 bg-[#121826]"
                />
                <span>Crea Tag Git (v{targetPreview.versionName}) nella cronologia</span>
              </label>
            </div>
          </div>

          <div className="lg:col-span-7 space-y-2">
            <label
              htmlFor="manager-package-changelog"
              className="block text-xs font-semibold text-[#EDF1FA]"
            >
              2. Note Changelog & Descrizione Aggiornamento (una voce per riga)
            </label>
            <textarea
              id="manager-package-changelog"
              rows={6}
              value={packageNotesDraft}
              onChange={(e) => setPackageNotesDraft(e.target.value)}
              placeholder={
                '- Miglioramenti interfaccia e velocità di risposta\n- Aggiornamento supporto iPhone PWA e pacchetto Android APK'
              }
              className="w-full rounded-xl border border-white/12 bg-[#121826] px-3.5 py-2.5 text-xs text-[#EDF1FA] placeholder:text-[#64748B] focus:border-emerald-400/60 focus:outline-none leading-relaxed"
            />
            <p className="text-[11px] text-[#9BAAC4]">
              Le note verranno salvate in <code className="font-mono">version.json</code>,{' '}
              <code className="font-mono">CHANGELOG.md</code>, nel commit GitHub e mostrate agli
              utenti dopo l’aggiornamento.
            </p>
          </div>
        </div>

        {/* Completeness & Preflight Diagnostics */}
        {completeness && (
          <div className="rounded-xl border border-white/10 bg-[#121826] p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#EDF1FA] flex items-center gap-2">
                <FileCode2 className="h-4 w-4 text-[#8CA4FF]" />
                Controllo Completezza Pacchetto ({completeness.totalFilesChecked} file inclusi)
              </span>
              <span
                className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                  completeness.ok
                    ? 'bg-emerald-500/20 text-emerald-300'
                    : 'bg-rose-500/20 text-rose-300'
                }`}
              >
                {completeness.ok ? 'Completo & Sicuro' : 'Richiede attenzione'}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
              {completeness.checks.map((chk) => (
                <div
                  key={chk.id}
                  className="flex items-start gap-2 rounded-lg border border-white/8 bg-[#0E1420] px-2.5 py-2 text-[11px]"
                >
                  {chk.ok ? (
                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                  ) : (
                    <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
                  )}
                  <div>
                    <p className="font-medium text-[#EDF1FA]">{chk.label}</p>
                    <p className="text-[#9BAAC4]">{chk.details}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Preflight Diff & Build Verification Results */}
        {preflight && (
          <div className="space-y-3">
            {preflight.buildVerification && (
              <div
                className={`rounded-xl border p-4 space-y-2 ${
                  preflight.buildVerification.passed
                    ? 'border-emerald-500/35 bg-emerald-950/15'
                    : 'border-rose-500/45 bg-rose-950/20'
                }`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-[#EDF1FA]">
                    Verifica Build Locale ({(preflight.buildVerification.totalDurationMs / 1000).toFixed(1)}s)
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowBuildOutput((v) => !v)}
                    className="inline-flex items-center gap-1 text-[11px] text-[#8CA4FF] cursor-pointer"
                  >
                    <span>{showBuildOutput ? 'Nascondi log' : 'Mostra log'}</span>
                    {showBuildOutput ? (
                      <ChevronUp className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                  {preflight.buildVerification.checks.map((step) => (
                    <div
                      key={step.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-white/10 bg-[#121826] px-3 py-2 text-xs"
                    >
                      <span className="flex items-center gap-1.5 text-[#CBD5E1] truncate">
                        {step.ok ? (
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                        ) : (
                          <AlertCircle className="h-3.5 w-3.5 shrink-0 text-rose-400" />
                        )}
                        <span className="truncate">{step.label}</span>
                      </span>
                      <span className="font-mono text-[11px] text-[#9BAAC4] shrink-0">
                        {(step.durationMs / 1000).toFixed(1)}s
                      </span>
                    </div>
                  ))}
                </div>

                {showBuildOutput && (
                  <div className="space-y-2 pt-1">
                    {preflight.buildVerification.checks.map((step) => (
                      <pre
                        key={step.id}
                        className="max-h-36 overflow-auto rounded-lg border border-white/10 bg-[#0B0F19] p-2.5 font-mono text-[10px] text-[#CBD5E1] whitespace-pre-wrap"
                      >
                        {`[${step.label}]\n${step.output}`}
                      </pre>
                    ))}
                  </div>
                )}
              </div>
            )}

            {diff && (
              <div className="rounded-xl border border-white/10 bg-[#121826] p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[#EDF1FA]">
                    <GitBranch className="h-4 w-4 text-[#8CA4FF]" />
                    <span>
                      Confronto con GitHub ({diff.repo} · {diff.defaultBranch})
                    </span>
                  </div>
                  {diff.ok && (
                    <button
                      type="button"
                      onClick={() => setShowDiffPaths((v) => !v)}
                      className="inline-flex items-center gap-1 text-[11px] text-[#8CA4FF] cursor-pointer"
                    >
                      <span>{showDiffPaths ? 'Nascondi file' : 'Vedi elenco file'}</span>
                      {showDiffPaths ? (
                        <ChevronUp className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5" />
                      )}
                    </button>
                  )}
                </div>

                {!diff.ok ? (
                  <p className="text-xs text-rose-300">{diff.error}</p>
                ) : (
                  <>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                      <div className="rounded-lg border border-white/8 bg-[#0E1420] px-3 py-2">
                        <span className="text-[#9BAAC4] block text-[11px]">Nuovi file</span>
                        <span className="font-mono font-semibold text-emerald-300">
                          +{diff.addedPaths.length}
                        </span>
                      </div>
                      <div className="rounded-lg border border-white/8 bg-[#0E1420] px-3 py-2">
                        <span className="text-[#9BAAC4] block text-[11px]">Modificati</span>
                        <span className="font-mono font-semibold text-[#8CA4FF]">
                          ~{diff.modifiedPaths.length}
                        </span>
                      </div>
                      <div className="rounded-lg border border-white/8 bg-[#0E1420] px-3 py-2">
                        <span className="text-[#9BAAC4] block text-[11px]">Rimossi</span>
                        <span className="font-mono font-semibold text-amber-300">
                          -{diff.deletedPaths.length}
                        </span>
                      </div>
                      <div className="rounded-lg border border-white/8 bg-[#0E1420] px-3 py-2">
                        <span className="text-[#9BAAC4] block text-[11px]">Invariati</span>
                        <span className="font-mono font-semibold text-[#CBD5E1]">
                          {diff.unchangedCount}
                        </span>
                      </div>
                    </div>

                    {diff.remoteDiverged && (
                      <div className="rounded-xl border border-amber-500/45 bg-amber-950/25 p-3 space-y-2 text-xs text-amber-100">
                        <p className="font-semibold flex items-center gap-1.5">
                          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-300" />
                          <span>
                            Attenzione: rilevati nuovi commit remoti su GitHub (HEAD{' '}
                            {diff.remoteHeadSha?.slice(0, 7)}) non ancora registrati localmente.
                          </span>
                        </p>
                        <label className="flex items-start gap-2 cursor-pointer text-[11px]">
                          <input
                            type="checkbox"
                            checked={confirmOverwriteRemote}
                            onChange={(e) => setConfirmOverwriteRemote(e.target.checked)}
                            className="mt-0.5 rounded border-amber-400/50 bg-[#121826]"
                          />
                          <span>
                            Confermo di aver controllato i file modificati e di voler allineare il
                            repository GitHub con la versione completa di NOVA AI Studio.
                          </span>
                        </label>
                      </div>
                    )}

                    {showDiffPaths && (
                      <div className="max-h-44 overflow-auto rounded-lg border border-white/10 bg-[#0B0F19] p-3 font-mono text-[11px] space-y-1">
                        {diff.addedPaths.map((p) => (
                          <div key={`a:${p}`} className="text-emerald-300">
                            + {p}
                          </div>
                        ))}
                        {diff.modifiedPaths.map((p) => (
                          <div key={`m:${p}`} className="text-[#8CA4FF]">
                            ~ {p}
                          </div>
                        ))}
                        {diff.deletedPaths.map((p) => (
                          <div key={`d:${p}`} className="text-rose-300">
                            - {p}
                          </div>
                        ))}
                        {diffPendingCount === 0 && (
                          <div className="text-[#9BAAC4]">
                            Nessuna differenza sui file sorgente rispetto a GitHub.
                          </div>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </div>
        )}

        {/* Package Error Report with Retry Preservation */}
        {packageErrorReport && (
          <div className="rounded-xl border border-rose-500/45 bg-rose-950/25 p-4 space-y-2 text-xs text-rose-100">
            <div className="flex items-start gap-2 font-semibold">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
              <span>{packageErrorReport.message}</span>
            </div>
            {packageErrorReport.buildVerification && (
              <div className="space-y-1.5 pt-1">
                {packageErrorReport.buildVerification.checks
                  .filter((c) => !c.ok)
                  .map((c) => (
                    <pre
                      key={c.id}
                      className="max-h-40 overflow-auto rounded-lg border border-rose-500/30 bg-[#0B0F19] p-2.5 font-mono text-[10px] text-rose-200 whitespace-pre-wrap"
                    >
                      {`[${c.label}]\n${c.output}`}
                    </pre>
                  ))}
              </div>
            )}
          </div>
        )}

        {/* Successful Push Banner */}
        {lastPackageResult && (
          <div className="rounded-xl border border-emerald-500/45 bg-emerald-950/25 p-4 space-y-2 text-xs text-emerald-100">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                <span>
                  Release v{lastPackageResult.versionManifest.versionName} (build{' '}
                  {lastPackageResult.versionManifest.versionCode}) pubblicata
                </span>
              </span>
              <span className="font-mono text-[11px] text-emerald-200">
                {lastPackageResult.githubPush.uploadedFilesCount} file caricati /{' '}
                {lastPackageResult.githubPush.totalFilesCount} totali
              </span>
            </div>

            <div className="flex flex-wrap gap-3 pt-1">
              {lastPackageResult.githubPush.commitUrl && (
                <a
                  href={lastPackageResult.githubPush.commitUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-mono text-[11px] text-emerald-300 hover:underline"
                >
                  <span>
                    Commit {lastPackageResult.githubPush.commitSha?.slice(0, 7)}
                    {lastPackageResult.githubPush.tagName
                      ? ` · Tag ${lastPackageResult.githubPush.tagName}`
                      : ''}
                  </span>
                  <ExternalLink className="h-3 w-3" />
                </a>
              )}
              <a
                href={lastPackageResult.githubPush.actionsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[11px] text-[#8CA4FF] hover:underline"
              >
                <span>Monitora compilazione APK su GitHub Actions</span>
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          </div>
        )}

        {/* Primary CTA Buttons */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 pt-1">
          <button
            type="button"
            disabled={preflightLoading || publishingPackage}
            onClick={() => void handleRunPreflight()}
            className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-white/15 bg-[#161E31] px-4 py-2.5 text-xs font-semibold text-[#EDF1FA] hover:bg-[#1E2942] disabled:opacity-60 cursor-pointer"
          >
            {preflightLoading ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Verifica progetto, build & GitHub...</span>
              </>
            ) : (
              <>
                <RefreshCw className="h-4 w-4 text-[#8CA4FF]" />
                <span>Verifica Modifiche & Pre-check Build</span>
              </>
            )}
          </button>

          <button
            type="button"
            disabled={
              publishingPackage ||
              preflightLoading ||
              !targetPreview.valid ||
              !hasGithubAuth ||
              conflictBlocked ||
              Boolean(completeness && !completeness.ok)
            }
            onClick={() => setPublishPackageModalOpen(true)}
            className="min-h-[46px] inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-xs sm:text-sm font-bold tracking-wide text-white hover:bg-emerald-500 disabled:opacity-45 disabled:cursor-not-allowed transition-colors cursor-pointer"
          >
            <UploadCloud className="h-4 w-4" />
            <span>CARICA AGGIORNAMENTO</span>
          </button>
        </div>
      </div>

      {/* FASE A & FASE B Split (APK SHA-256 verification + Approved Release distribution) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* PHASE A: Prepare & Verify Candidate Build */}
        <div className="rounded-xl border border-white/10 bg-[#0E1420] p-4 space-y-3.5 flex flex-col justify-between">
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-[#8CA4FF]">
                FASE A · Verifica APK da GitHub Release
              </span>
              {candidate && (
                <span className="rounded-md border border-amber-400/35 bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-200">
                  {candidate.buildStatus === 'published'
                    ? 'Già inviata'
                    : 'Pronta (NON pubblicata)'}
                </span>
              )}
            </div>

            <p className="text-xs text-[#9BAAC4] leading-relaxed">
              Quando GitHub Actions ha terminato l’APK, scaricalo qui, verifica il formato binario e calcola l’impronta crittografica <span className="font-mono text-[#CBD5E1]">SHA-256</span> prima di inviarlo ai telefoni Android.
            </p>

            <div>
              <label
                htmlFor="manager-changelog-input"
                className="block text-[11px] font-medium text-[#CBD5E1] mb-1"
              >
                Note di rilascio APK (visibili agli utenti Android)
              </label>
              <textarea
                id="manager-changelog-input"
                rows={3}
                value={changelogDraft}
                onChange={(e) => setChangelogDraft(e.target.value)}
                placeholder="Descrivi le novità dell’APK Android (es. migliorata dettatura e stabilità)..."
                className="w-full rounded-xl border border-white/12 bg-[#121826] px-3 py-2 text-xs text-[#EDF1FA] placeholder:text-[#64748B] focus:border-[#4F6DF5] focus:outline-none"
              />
            </div>

            {candidate && (
              <div className="rounded-xl border border-white/8 bg-[#121826] p-3 space-y-1 text-[11px]">
                <p className="font-semibold text-[#EDF1FA]">
                  Candidata: v{candidate.versionName} (build {candidate.versionCode}) ·{' '}
                  {formatCloudBytes(candidate.sizeBytes)}
                </p>
                <p className="font-mono text-[#9BAAC4] truncate">{candidate.assetName}</p>
                <p className="font-mono text-[10px] text-emerald-300/90 break-all">
                  SHA-256: {candidate.sha256}
                </p>
              </div>
            )}
          </div>

          <button
            type="button"
            disabled={preparing}
            onClick={() => void handlePrepareCandidate()}
            className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#4F6DF5] px-4 py-2 text-xs font-semibold text-white hover:bg-[#5F7BFF] transition-colors cursor-pointer disabled:opacity-60"
          >
            {preparing ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Verifica APK e calcolo SHA-256...</span>
              </>
            ) : (
              <>
                <Rocket className="h-4 w-4" />
                <span>Prepara e verifica APK candidata</span>
              </>
            )}
          </button>
        </div>

        {/* PHASE B: Explicit Manager Approval */}
        <div className="rounded-xl border border-white/10 bg-[#0E1420] p-4 space-y-3.5 flex flex-col justify-between">
          <div className="space-y-3">
            <span className="text-xs font-semibold uppercase tracking-wider text-emerald-300">
              FASE B · Invio APK agli Utenti Android
            </span>

            {approved ? (
              <div className="rounded-xl border border-emerald-500/35 bg-emerald-950/20 p-3.5 space-y-1.5 text-xs">
                <p className="font-semibold text-emerald-200">
                  Ultima release APK approvata attiva:
                </p>
                <p className="font-mono text-emerald-100">
                  v{approved.versionName} (build {approved.versionCode})
                  {approved.sizeBytes ? ` · ${formatCloudBytes(approved.sizeBytes)}` : ''}
                </p>
                <p className="text-[11px] text-emerald-200/80">
                  Approvata il {new Date(approved.approvedAt || approved.publishedAt).toLocaleString('it-IT')}
                </p>
              </div>
            ) : (
              <div className="rounded-xl border border-white/8 bg-[#121826] p-3.5 text-xs text-[#9BAAC4]">
                Nessuna release APK è ancora stata approvata per i dispositivi utente.
              </div>
            )}

            <p className="text-xs text-[#9BAAC4] leading-relaxed">
              Solo dopo la tua conferma esplicita tutti i dispositivi Android con app installata vedranno il pulsante verde <strong>AGGIORNAMENTO</strong>.
            </p>
          </div>

          <button
            type="button"
            disabled={!candidate || preparing || publishing}
            onClick={() => setConfirmDialogOpen(true)}
            className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-xs font-bold tracking-wide text-white hover:bg-emerald-500 disabled:opacity-45 disabled:cursor-not-allowed transition-colors cursor-pointer"
          >
            <Send className="h-4 w-4" />
            <span>INVIA AGGIORNAMENTO AGLI UTENTI</span>
          </button>
        </div>
      </div>

      {/* Cronologia Versioni */}
      {manifest?.history && manifest.history.length > 0 && (
        <div className="rounded-xl border border-white/10 bg-[#0E1420] p-4 space-y-3">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-[#8CA4FF]">
            <History className="h-4 w-4" />
            <span>Cronologia Versioni Rilasciate ({manifest.history.length})</span>
          </div>

          <div className="space-y-2.5 max-h-72 overflow-y-auto pr-1">
            {manifest.history.map((entry) => (
              <div
                key={`${entry.versionName}-${entry.versionCode}`}
                className="rounded-xl border border-white/8 bg-[#121826] p-3.5 space-y-1.5 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-semibold text-[#EDF1FA]">
                      v{entry.versionName} (build {entry.versionCode})
                    </span>
                    {entry.githubTag && (
                      <span className="rounded border border-white/12 bg-[#0E1420] px-1.5 py-0.5 font-mono text-[10px] text-[#8CA4FF]">
                        {entry.githubTag}
                      </span>
                    )}
                    {entry.githubCommitSha && (
                      <span className="font-mono text-[10px] text-[#9BAAC4]">
                        {entry.githubCommitSha.slice(0, 7)}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 text-[10px]">
                    {entry.webPublished && (
                      <span className="rounded bg-sky-500/15 px-1.5 py-0.5 text-sky-300">
                        Web/PWA
                      </span>
                    )}
                    {entry.androidWorkflowTriggered && (
                      <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-emerald-300">
                        Android Action
                      </span>
                    )}
                    <span className="text-[#7D8DA8]">
                      {new Date(entry.date).toLocaleDateString('it-IT')}
                    </span>
                  </div>
                </div>
                {entry.summary && <p className="text-[#CBD5E1]">{entry.summary}</p>}
                {entry.changes.length > 1 && (
                  <ul className="list-disc list-inside text-[11px] text-[#9BAAC4] space-y-0.5">
                    {entry.changes.slice(0, 6).map((ch, idx) => (
                      <li key={idx}>{ch}</li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Summary & Confirmation Modal for CARICA AGGIORNAMENTO */}
      {publishPackageModalOpen &&
        createPortal(
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
            role="dialog"
            aria-modal="true"
            aria-labelledby="confirm-package-publish-title"
          >
            <div className="w-full max-w-lg rounded-2xl border border-white/15 bg-[#121826] p-5 text-[#EDF1FA] shadow-2xl space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 id="confirm-package-publish-title" className="text-base font-semibold">
                    Riepilogo & Conferma — CARICA AGGIORNAMENTO
                  </h3>
                  <p className="mt-0.5 text-xs text-[#9BAAC4]">
                    Conferma i parametri prima di pubblicare il pacchetto completo.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={publishingPackage}
                  onClick={() => setPublishPackageModalOpen(false)}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-[#161E31] text-[#CBD5E1] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="rounded-xl border border-white/10 bg-[#0E1420] p-4 space-y-2.5 text-xs">
                <div className="flex justify-between gap-2">
                  <span className="text-[#9BAAC4]">Versione attuale → nuova:</span>
                  <span className="font-mono font-semibold text-emerald-300">
                    v{currentVersionName} (b{currentVersionCode}) → v{targetPreview.versionName} (b
                    {targetPreview.versionCode})
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[#9BAAC4]">Repository GitHub:</span>
                  <span className="font-mono text-[#EDF1FA]">
                    {repoInput.trim() || state?.githubRepo || 'Non configurato'}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[#9BAAC4]">Verifica TypeScript & Build:</span>
                  <span className="text-[#CBD5E1]">
                    {runChecks ? 'Obbligatoria prima del push' : 'Disattivata manualmente'}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[#9BAAC4]">Target pubblicazione:</span>
                  <span className="text-[#CBD5E1]">
                    GitHub + Web/PWA iPhone{triggerAndroidBuild ? ' + Build APK Android' : ''}
                  </span>
                </div>
                {diff && diff.ok && (
                  <div className="flex justify-between gap-2">
                    <span className="text-[#9BAAC4]">File rispetto a GitHub:</span>
                    <span className="font-mono text-[#8CA4FF]">
                      +{diff.addedPaths.length} / ~{diff.modifiedPaths.length} / -
                      {diff.deletedPaths.length}
                    </span>
                  </div>
                )}
                <div className="border-t border-white/8 pt-2">
                  <span className="block text-[#9BAAC4] mb-1">Changelog della versione:</span>
                  <p className="whitespace-pre-wrap text-[#EDF1FA] leading-relaxed max-h-32 overflow-y-auto">
                    {packageNotesDraft.trim() ||
                      `Aggiornamento NOVA AI v${targetPreview.versionName} (build ${targetPreview.versionCode}).`}
                  </p>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  disabled={publishingPackage}
                  onClick={() => setPublishPackageModalOpen(false)}
                  className="min-h-[40px] rounded-xl border border-white/12 bg-[#161E31] px-4 py-2 text-xs font-medium text-[#CBD5E1] hover:bg-[#1E2942] cursor-pointer"
                >
                  Annulla
                </button>
                <button
                  type="button"
                  disabled={publishingPackage}
                  onClick={() => void handleConfirmPublishPackage()}
                  className="min-h-[40px] inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-60 cursor-pointer"
                >
                  {publishingPackage ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>Verifica, Build & Push su GitHub...</span>
                    </>
                  ) : (
                    <>
                      <UploadCloud className="h-3.5 w-3.5" />
                      <span>Conferma e Carica Aggiornamento</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Explicit Confirmation Dialog for FASE B APK distribution */}
      {confirmDialogOpen && candidate &&
        createPortal(
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
            role="dialog"
            aria-modal="true"
            aria-labelledby="confirm-publish-title"
          >
            <div className="w-full max-w-md rounded-2xl border border-white/15 bg-[#121826] p-5 text-[#EDF1FA] shadow-2xl space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 id="confirm-publish-title" className="text-base font-semibold">
                    Conferma invio aggiornamento agli utenti
                  </h3>
                  <p className="mt-0.5 text-xs text-[#9BAAC4]">
                    Verifica i dettagli prima di autorizzare la distribuzione.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setConfirmDialogOpen(false)}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white/10 bg-[#161E31] text-[#CBD5E1] cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="rounded-xl border border-white/10 bg-[#0E1420] p-4 space-y-2.5 text-xs">
                <div className="flex justify-between gap-2">
                  <span className="text-[#9BAAC4]">Versione:</span>
                  <span className="font-mono font-semibold text-[#EDF1FA]">
                    v{candidate.versionName} (build {candidate.versionCode})
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[#9BAAC4]">Stato compilazione:</span>
                  <span className="font-semibold text-emerald-300">
                    Verificata ({candidate.workflowConclusion || 'success'})
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-[#9BAAC4]">Dimensione APK:</span>
                  <span className="font-mono text-[#CBD5E1]">
                    {formatCloudBytes(candidate.sizeBytes)}
                  </span>
                </div>
                <div className="border-t border-white/8 pt-2">
                  <span className="block text-[#9BAAC4] mb-1">Modifiche comunicate agli utenti:</span>
                  <p className="whitespace-pre-wrap text-[#EDF1FA] leading-relaxed">
                    {changelogDraft.trim() || candidate.changelog}
                  </p>
                </div>
                <div className="border-t border-white/8 pt-2">
                  <span className="block text-[11px] text-[#9BAAC4] mb-1">SHA-256 verificato:</span>
                  <p className="break-all font-mono text-[10px] text-emerald-300">
                    {candidate.sha256}
                  </p>
                </div>
              </div>

              <div className="flex items-center justify-end gap-2.5">
                <button
                  type="button"
                  disabled={publishing}
                  onClick={() => setConfirmDialogOpen(false)}
                  className="min-h-[40px] rounded-xl border border-white/12 bg-[#161E31] px-4 py-2 text-xs font-medium text-[#CBD5E1] hover:bg-[#1E2942] cursor-pointer"
                >
                  Annulla
                </button>
                <button
                  type="button"
                  disabled={publishing}
                  onClick={() => void handleConfirmPublishToUsers()}
                  className="min-h-[40px] inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-60 cursor-pointer"
                >
                  {publishing ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>Invio in corso...</span>
                    </>
                  ) : (
                    <>
                      <Send className="h-3.5 w-3.5" />
                      <span>Conferma e invia ora</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </section>
  );
};
