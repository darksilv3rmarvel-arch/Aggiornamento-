import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  Loader2,
  RefreshCw,
  Settings,
  ShieldCheck,
  Smartphone,
  X,
} from 'lucide-react';
import type {
  ApprovedUpdateRelease,
  UpdateInstallStatus,
  WebLiveVersionInfo,
} from '../hooks/useAppUpdates';
import { copyTextToClipboard } from '../hooks/useAndroidApkRelease';
import type {
  DownloadProgressEvent,
  InstalledAppVersionInfo,
} from '../utils/nativeUpdater';
import { formatCloudBytes } from '../utils/cloudWeight';
import { isNativeAndroid } from '../utils/platform';

interface UpdateCenterModalProps {
  isOpen: boolean;
  onClose: () => void;
  installedVersion: InstalledAppVersionInfo | null;
  approvedRelease: ApprovedUpdateRelease | null;
  webLatestRelease?: WebLiveVersionInfo | null;
  updateAvailable: boolean;
  isChecking: boolean;
  installStatus: UpdateInstallStatus;
  downloadProgress: DownloadProgressEvent | null;
  installError: string | null;
  postUpdateMessage: string | null;
  onDismissPostUpdate: () => void;
  onCheckNow: () => Promise<void>;
  onStartUpdate: () => Promise<void>;
  onApplyWebUpdate?: () => Promise<void>;
  onOpenUnknownSourcesSettings: () => Promise<void>;
  onResetState: () => void;
  lastCheckedAt?: string | null;
  webUpdateReady?: boolean;
  isApplyingWebUpdate?: boolean;
  isManager?: boolean;
  onOpenManagerUpdates?: () => void;
}

export const UpdateCenterModal: React.FC<UpdateCenterModalProps> = ({
  isOpen,
  onClose,
  installedVersion,
  approvedRelease,
  webLatestRelease = null,
  updateAvailable,
  isChecking,
  installStatus,
  downloadProgress,
  installError,
  postUpdateMessage,
  onDismissPostUpdate,
  onCheckNow,
  onStartUpdate,
  onApplyWebUpdate,
  onOpenUnknownSourcesSettings,
  onResetState,
  lastCheckedAt,
  webUpdateReady = false,
  isApplyingWebUpdate = false,
  isManager = false,
  onOpenManagerUpdates,
}) => {
  const [copiedSha, setCopiedSha] = useState(false);
  const nativeAndroid = isNativeAndroid();

  if (!isOpen) return null;

  const isBusy =
    installStatus === 'downloading' ||
    installStatus === 'verifying' ||
    installStatus === 'installing';

  const handleCopySha = async () => {
    if (!approvedRelease?.sha256) return;
    const ok = await copyTextToClipboard(approvedRelease.sha256);
    if (!ok) return;
    setCopiedSha(true);
    window.setTimeout(() => setCopiedSha(false), 2000);
  };

  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="update-center-title"
    >
      <div className="w-full max-w-lg rounded-2xl border border-white/12 bg-[#121826] text-[#EDF1FA] shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-white/10 px-5 py-4">
          <div className="flex items-center gap-3">
            <span
              className={`inline-flex h-10 w-10 items-center justify-center rounded-xl ${
                updateAvailable
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : 'bg-[#161E31] text-[#8CA4FF]'
              }`}
            >
              <Smartphone className="h-5 w-5" />
            </span>
            <div>
              <h2 id="update-center-title" className="text-base font-semibold text-[#EDF1FA]">
                Aggiornamento NOVA
              </h2>
              <p className="text-xs text-[#9BAAC4]">
                Versione attuale:{' '}
                <span className="font-mono text-[#CBD5E1]">
                  v{installedVersion?.versionName || '1.0.0'} (build{' '}
                  {installedVersion?.versionCode || 1})
                </span>
                {lastCheckedAt ? (
                  <span>
                    {' '}
                    · Controllo:{' '}
                    {new Date(lastCheckedAt).toLocaleTimeString('it-IT', {
                      hour: '2-digit',
                      minute: '2-digit',
                      second: '2-digit',
                    })}
                  </span>
                ) : null}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-white/10 bg-[#161E31] text-[#CBD5E1] hover:text-white cursor-pointer"
            aria-label="Chiudi finestra aggiornamento"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[80vh] overflow-y-auto">
          {postUpdateMessage && (
            <div className="flex items-start justify-between gap-3 rounded-xl border border-emerald-500/40 bg-emerald-950/30 p-3.5 text-xs text-emerald-100">
              <div className="flex items-start gap-2">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                <span>{postUpdateMessage}</span>
              </div>
              <button
                type="button"
                onClick={onDismissPostUpdate}
                className="text-[11px] font-medium text-emerald-300 hover:underline cursor-pointer shrink-0"
              >
                OK
              </button>
            </div>
          )}

          {/* Web / PWA (iPhone Safari & Android Chrome) Live Release Card */}
          {!nativeAndroid && (webLatestRelease || webUpdateReady) && (
            <div
              className={`rounded-xl border p-4 space-y-2 ${
                webUpdateReady
                  ? 'border-emerald-500/45 bg-emerald-950/25'
                  : 'border-white/10 bg-[#0E1420]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#EDF1FA]">
                  <CheckCircle2
                    className={`h-4 w-4 shrink-0 ${
                      webUpdateReady ? 'text-emerald-400' : 'text-[#8CA4FF]'
                    }`}
                  />
                  <span>
                    {webUpdateReady
                      ? 'Nuova versione Web/PWA pronta su iPhone & Android Browser'
                      : 'Web / PWA (iPhone & Browser Android) aggiornata'}
                  </span>
                </div>
                {webLatestRelease && (
                  <span className="font-mono text-[11px] text-[#CBD5E1]">
                    v{webLatestRelease.versionName} (build {webLatestRelease.versionCode})
                  </span>
                )}
              </div>
              {webLatestRelease?.changelogSummary && (
                <p className="text-xs text-[#CBD5E1] leading-relaxed">
                  {webLatestRelease.changelogSummary}
                </p>
              )}
              <p className="text-[11px] text-[#9BAAC4]">
                Su iPhone (Safari o app aggiunta a Schermata Home), premi «{webUpdateReady ? 'Applica ultime modifiche' : 'Aggiorna app ora'}» per caricare la versione più recente senza perdere chat o dati locali.
              </p>
            </div>
          )}

          {/* Status Banner (Android APK) */}
          {updateAvailable && approvedRelease ? (
            <div className="rounded-xl border border-emerald-500/40 bg-emerald-950/25 p-4 space-y-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-emerald-200">
                <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
                <span>È disponibile un nuovo aggiornamento APK di Nova</span>
              </div>
              <p className="text-xs text-emerald-100/90">
                Versione approvata:{' '}
                <strong className="font-mono">
                  v{approvedRelease.versionName} (build {approvedRelease.versionCode})
                </strong>
                {approvedRelease.sizeBytes
                  ? ` · ${formatCloudBytes(approvedRelease.sizeBytes)}`
                  : ''}
              </p>
            </div>
          ) : approvedRelease ? (
            <div className="rounded-xl border border-white/10 bg-[#0E1420] p-4 space-y-1.5">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#EDF1FA]">
                <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                <span>APK Android aggiornato all’ultima release approvata.</span>
              </div>
              <p className="text-xs text-[#9BAAC4]">
                Ultima versione APK distribuita dal Manager:{' '}
                <span className="font-mono text-[#CBD5E1]">
                  v{approvedRelease.versionName} (build {approvedRelease.versionCode})
                </span>
              </p>
            </div>
          ) : (
            <div className="rounded-xl border border-white/10 bg-[#0E1420] p-4 space-y-1.5 text-xs text-[#9BAAC4]">
              <p className="font-semibold text-[#EDF1FA]">
                Nessun aggiornamento APK in attesa al momento
              </p>
              <p>
                Il Manager non ha ancora approvato un nuovo APK Android per la distribuzione agli utenti.
              </p>
            </div>
          )}

          {/* Changelog & Integrity Checksum */}
          {approvedRelease && (
            <div className="rounded-xl border border-white/10 bg-[#0E1420] p-4 space-y-3">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-[#8CA4FF]">
                  Novità della versione {approvedRelease.versionName}
                </p>
                <p className="mt-1.5 whitespace-pre-wrap text-xs leading-relaxed text-[#CBD5E1]">
                  {approvedRelease.changelog || 'Aggiornamento di stabilità e funzionalità NOVA.'}
                </p>
              </div>

              <div className="border-t border-white/8 pt-3 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[#9BAAC4]">
                    <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
                    Verifica integrità SHA-256
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopySha()}
                    className="inline-flex items-center gap-1 text-[11px] text-[#8CA4FF] hover:text-white cursor-pointer"
                  >
                    {copiedSha ? (
                      <>
                        <Check className="h-3 w-3 text-emerald-400" />
                        <span>Copiato</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" />
                        <span>Copia hash</span>
                      </>
                    )}
                  </button>
                </div>
                <p className="break-all rounded-lg border border-white/8 bg-[#0B0F19] px-2.5 py-1.5 font-mono text-[10px] text-[#9BAAC4]">
                  {approvedRelease.sha256}
                </p>
              </div>
            </div>
          )}

          {/* Native Download & Verify Progress */}
          {(installStatus === 'downloading' || installStatus === 'verifying') && (
            <div className="rounded-xl border border-[#4F6DF5]/35 bg-[#0E1420] p-4 space-y-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-[#EDF1FA] flex items-center gap-2">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#8CA4FF]" />
                  {installStatus === 'verifying'
                    ? 'Verifica firma integrità SHA-256 in corso...'
                    : 'Download pacchetto APK approvato...'}
                </span>
                <span className="font-mono text-[#8CA4FF] tabular-nums">
                  {downloadProgress ? `${downloadProgress.percent}%` : '...'}
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-[#182135]">
                <div
                  className="h-full bg-emerald-500 transition-all duration-200"
                  style={{
                    width: `${installStatus === 'verifying' ? 100 : downloadProgress?.percent || 8}%`,
                  }}
                />
              </div>
              {downloadProgress && downloadProgress.totalBytes > 0 && (
                <p className="text-[11px] text-[#9BAAC4] tabular-nums">
                  {formatCloudBytes(downloadProgress.downloadedBytes)} /{' '}
                  {formatCloudBytes(downloadProgress.totalBytes)}
                </p>
              )}
            </div>
          )}

          {/* Error / Permission / Cancelled Feedback */}
          {installError && (
            <div className="rounded-xl border border-amber-500/35 bg-amber-950/25 p-3.5 space-y-2.5 text-xs text-amber-100">
              <div className="flex items-start gap-2">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
                <span>{installError}</span>
              </div>

              {installStatus === 'permission_required' && nativeAndroid && (
                <button
                  type="button"
                  onClick={() => void onOpenUnknownSourcesSettings()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-amber-500/20 border border-amber-400/40 px-3 py-1.5 text-xs font-semibold text-amber-100 hover:bg-amber-500/30 cursor-pointer"
                >
                  <Settings className="h-3.5 w-3.5" />
                  <span>Apri impostazioni «Consenti da questa origine»</span>
                </button>
              )}
            </div>
          )}

          {/* Data Preservation Guarantee */}
          <p className="text-[11px] leading-relaxed text-[#9BAAC4]">
            L’aggiornamento utilizza l’installer standard di Android (`ai.nova.personal`) e preserva tutte le conversazioni, la memoria personale, le preferenze e i progetti salvati sul dispositivo.
          </p>
        </div>

        {/* Footer Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 border-t border-white/10 bg-[#0E1420] px-5 py-3.5">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isChecking || isBusy || isApplyingWebUpdate}
              onClick={() => {
                onResetState();
                void onCheckNow();
              }}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-white/12 bg-[#161E31] px-3.5 py-2 text-xs font-medium text-[#CBD5E1] hover:bg-[#1E2942] hover:text-white disabled:opacity-50 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isChecking ? 'animate-spin' : ''}`} />
              <span>Controlla ora</span>
            </button>

            {!nativeAndroid && onApplyWebUpdate && (
              <button
                type="button"
                disabled={isApplyingWebUpdate || isBusy}
                onClick={() => void onApplyWebUpdate()}
                className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-60 ${
                  webUpdateReady
                    ? 'bg-emerald-600 text-white hover:bg-emerald-500'
                    : 'border border-white/12 bg-[#161E31] text-[#EDF1FA] hover:bg-[#1E2942]'
                }`}
              >
                {isApplyingWebUpdate ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="h-3.5 w-3.5" />
                )}
                <span>{webUpdateReady ? 'Applica ultime modifiche' : 'Aggiorna app ora'}</span>
              </button>
            )}

            {isManager && !approvedRelease && onOpenManagerUpdates && (
              <button
                type="button"
                onClick={onOpenManagerUpdates}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#4F6DF5]/40 bg-[#4F6DF5]/15 px-3.5 py-2 text-xs font-semibold text-[#CBD5E1] hover:bg-[#4F6DF5]/25 hover:text-white cursor-pointer"
              >
                <Settings className="h-3.5 w-3.5 text-[#8CA4FF]" />
                <span>Gestisci & Carica Aggiornamento</span>
              </button>
            )}
          </div>

          {approvedRelease && (
            <div className="flex items-center gap-2">
              {approvedRelease.releasePageUrl && (
                <a
                  href={approvedRelease.releasePageUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-white/12 bg-[#161E31] px-3 py-2 text-xs font-medium text-[#CBD5E1] hover:bg-[#1E2942]"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  <span>Release</span>
                </a>
              )}

              <button
                type="button"
                disabled={isBusy}
                onClick={() => void onStartUpdate()}
                className={`inline-flex min-h-[40px] items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold text-white transition-colors cursor-pointer disabled:opacity-60 ${
                  updateAvailable
                    ? 'bg-emerald-600 hover:bg-emerald-500'
                    : 'bg-[#4F6DF5] hover:bg-[#5F7BFF]'
                }`}
              >
                {isBusy ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>Operazione in corso...</span>
                  </>
                ) : (
                  <>
                    <Download className="h-3.5 w-3.5" />
                    <span>
                      {nativeAndroid
                        ? 'Scarica, verifica e installa'
                        : 'Scarica APK verificato'}
                    </span>
                  </>
                )}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
};
