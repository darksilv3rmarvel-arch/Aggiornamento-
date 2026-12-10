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
  PlusSquare,
  RefreshCw,
  Settings2,
  Share,
  Smartphone,
  WifiOff,
  X,
} from 'lucide-react';
import { useOnlineStatus, usePWAInstall } from '../hooks/usePWAInstall';
import {
  buildDirectApkEndpointUrl,
  copyTextToClipboard,
  useAndroidApkRelease,
} from '../hooks/useAndroidApkRelease';
import { formatCloudBytes } from '../utils/cloudWeight';
import { isNativePlatform } from '../utils/platform';

export const PWAInstallButton: React.FC<{ compact?: boolean; isManager?: boolean }> = ({
  compact = false,
  isManager = false,
}) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  const { savedSource, isChecking, releaseInfo, checkRelease, saveReleaseSource } =
    useAndroidApkRelease();
  const [showApkConfig, setShowApkConfig] = useState(false);
  const [sourceDraft, setSourceDraft] = useState(savedSource);
  const [copiedApkLink, setCopiedApkLink] = useState(false);

  if (isInstalled || isNativePlatform()) {
    return null;
  }

  const handleCopyApkLink = async (url: string) => {
    const ok = await copyTextToClipboard(url);
    if (!ok) return;
    setCopiedApkLink(true);
    window.setTimeout(() => setCopiedApkLink(false), 2200);
  };

  const handleSaveApkSource = (e: React.FormEvent) => {
    e.preventDefault();
    saveReleaseSource(sourceDraft);
    setShowApkConfig(false);
  };

  const directApkEndpointUrl = buildDirectApkEndpointUrl(savedSource);
  const apkDownloadLink = directApkEndpointUrl;

  const handleOpenGithubInstallSection = () => {
    setShowGuide(false);
    window.dispatchEvent(new CustomEvent('nova-navigate-install'));
  };

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className="inline-flex items-center gap-2 rounded-lg bg-[#4F6DF5] px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-[#5F7BFF] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6382FF] whitespace-nowrap shrink-0 cursor-pointer"
      >
        <Download className="h-4 w-4 shrink-0" />
        <span>{compact ? 'Installa' : 'Installa App'}</span>
      </button>
    );
  }

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setSourceDraft(savedSource);
          setShowGuide(true);
        }}
        className="inline-flex items-center gap-2 rounded-lg border border-white/12 bg-[#161E31] px-3.5 py-2 text-xs sm:text-sm font-medium text-[#EDF1FA] transition-colors hover:bg-[#1E2942] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6382FF] whitespace-nowrap shrink-0 cursor-pointer"
      >
        <Smartphone className="h-4 w-4 shrink-0 text-[#8CA4FF]" />
        <span>{isIOS ? 'Installa su iPhone' : compact ? 'App' : 'Installa App'}</span>
      </button>

      {showGuide &&
        createPortal(
          <div
            className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-sm p-3 sm:p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="pwa-guide-title"
          >
            <div className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl border border-white/10 bg-[#121826] p-5 sm:p-6 shadow-2xl">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h3 id="pwa-guide-title" className="text-lg font-semibold text-[#EDF1FA]">
                    Installa NOVA sul telefono
                  </h3>
                  <p className="mt-1 text-sm text-[#9BAAC4]">
                    Usa NOVA come applicazione autonoma a schermo intero con accesso rapido.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowGuide(false)}
                  className="min-h-[40px] min-w-[40px] inline-flex items-center justify-center rounded-lg text-[#9BAAC4] hover:bg-white/5 hover:text-white cursor-pointer"
                  aria-label="Chiudi finestra"
                >
                  <X className="h-5 w-5" />
                </button>
              </div>

              <div className="mt-5 space-y-4">
                <div className="rounded-xl border border-white/8 bg-[#0E1420] p-4">
                  <p className="text-sm font-semibold text-[#EDF1FA]">iPhone e iPad (Safari)</p>
                  <ol className="mt-2.5 space-y-2 text-sm text-[#AAB8CE]">
                    <li className="flex items-center gap-2.5">
                      <Share className="h-4 w-4 shrink-0 text-[#6382FF]" />
                      <span>1. Tocca il pulsante Condividi nella barra di Safari.</span>
                    </li>
                    <li className="flex items-center gap-2.5">
                      <PlusSquare className="h-4 w-4 shrink-0 text-[#6382FF]" />
                      <span>2. Scorri e seleziona Aggiungi alla schermata Home.</span>
                    </li>
                  </ol>
                </div>

                <div className="rounded-xl border border-white/8 bg-[#0E1420] p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-sm font-semibold text-[#EDF1FA]">
                        Android (APK e Chrome)
                      </p>
                      <p className="mt-0.5 text-xs text-[#9BAAC4]">
                        Scarica l’APK o copia il link diretto per installarlo su Android.
                      </p>
                    </div>
                    {isManager && (
                      <button
                        type="button"
                        onClick={() => {
                          setSourceDraft(savedSource);
                          setShowApkConfig((prev) => !prev);
                        }}
                        className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-[#161E31] px-2.5 py-1 text-[11px] font-medium text-[#CBD5E1] hover:text-white cursor-pointer shrink-0"
                      >
                        <Settings2 className="h-3.5 w-3.5 text-[#8CA4FF]" />
                        <span>{showApkConfig ? 'Chiudi' : 'Configura'}</span>
                      </button>
                    )}
                  </div>

                  {isManager && showApkConfig && (
                    <form
                      onSubmit={handleSaveApkSource}
                      className="rounded-lg border border-[#4F6DF5]/35 bg-[#121826] p-2.5 space-y-2"
                    >
                      <label htmlFor="modal-apk-source" className="block text-[11px] font-medium text-[#CBD5E1]">
                        Repository GitHub (es. utente/nova-ai) o URL Release APK
                      </label>
                      <div className="flex gap-2">
                        <input
                          id="modal-apk-source"
                          type="text"
                          value={sourceDraft}
                          onChange={(e) => setSourceDraft(e.target.value)}
                          placeholder="utente/nova-ai"
                          className="min-h-[38px] flex-1 min-w-0 rounded-lg border border-white/12 bg-[#0B0F19] px-2.5 py-1.5 text-xs text-[#EDF1FA] placeholder:text-[#64748B] focus:border-[#4F6DF5] focus:outline-none"
                        />
                        <button
                          type="submit"
                          className="min-h-[38px] rounded-lg bg-[#4F6DF5] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#5F7BFF] cursor-pointer shrink-0"
                        >
                          Salva
                        </button>
                      </div>
                    </form>
                  )}

                  {isChecking ? (
                    <div className="flex items-center gap-2 rounded-lg border border-white/8 bg-[#121826] px-3 py-2 text-xs text-[#AAB8CE]">
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-[#8CA4FF] shrink-0" />
                      <span>Controllo ultima versione APK Android...</span>
                    </div>
                  ) : releaseInfo.available && releaseInfo.verified && releaseInfo.downloadUrl ? (
                    <div className="space-y-2.5 rounded-lg border border-emerald-500/30 bg-emerald-950/20 p-3">
                      <div className="flex items-center justify-between gap-2 text-xs text-emerald-100">
                        <span className="inline-flex items-center gap-1.5 font-medium">
                          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                          <span>
                            APK pronto per l’installazione
                            {releaseInfo.version ? ` (${releaseInfo.version})` : ''}
                            {releaseInfo.sizeBytes ? ` · ${formatCloudBytes(releaseInfo.sizeBytes)}` : ''}
                          </span>
                        </span>
                        <button
                          type="button"
                          onClick={() => void checkRelease(savedSource, true)}
                          className="rounded p-1 text-emerald-200/80 hover:bg-white/10 hover:text-white cursor-pointer"
                          title="Aggiorna stato APK"
                          aria-label="Aggiorna stato APK"
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                        </button>
                      </div>

                      {/* Copyable direct APK download URL */}
                      <div className="space-y-1">
                        <label
                          htmlFor="modal-apk-direct-link"
                          className="block text-[11px] font-medium text-emerald-200/85"
                        >
                          Link diretto per download e installazione APK:
                        </label>
                        <div className="flex items-center gap-1.5">
                          <input
                            id="modal-apk-direct-link"
                            type="text"
                            readOnly
                            aria-label="Link diretto download APK Android"
                            value={apkDownloadLink}
                            onFocus={(e) => e.currentTarget.select()}
                            className="min-h-[38px] flex-1 min-w-0 rounded-lg border border-white/12 bg-[#0B0F19] px-2.5 py-1.5 font-mono text-[11px] text-[#CBD5E1] focus:border-[#4F6DF5] focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => void handleCopyApkLink(apkDownloadLink)}
                            className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#161E31] px-3 py-1.5 text-xs font-medium text-[#EDF1FA] hover:bg-[#1E2942] cursor-pointer whitespace-nowrap shrink-0"
                          >
                            {copiedApkLink ? (
                              <>
                                <Check className="h-3.5 w-3.5 text-emerald-400" />
                                <span className="text-emerald-300">Copiato</span>
                              </>
                            ) : (
                              <>
                                <Copy className="h-3.5 w-3.5 text-[#8CA4FF]" />
                                <span>Copia link</span>
                              </>
                            )}
                          </button>
                        </div>
                      </div>

                      <a
                        href={apkDownloadLink}
                        download={releaseInfo.assetName || 'NOVA-AI.apk'}
                        rel="noopener noreferrer"
                        className="w-full min-h-[40px] inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-500 transition-colors"
                      >
                        <Download className="h-3.5 w-3.5 shrink-0" />
                        <span>
                          Scarica e installa APK Android
                          {releaseInfo.version ? ` (${releaseInfo.version})` : ''}
                        </span>
                      </a>

                      <p className="text-[11px] leading-relaxed text-emerald-100/80">
                        Dopo il download, tocca il file <span className="font-mono">.apk</span> dalle notifiche o da Download e premi <strong>Installa</strong> (se richiesto, attiva «Consenti da questa origine»).
                      </p>
                    </div>
                  ) : (
                    <div className="space-y-2.5 rounded-lg border border-white/10 bg-[#121826] p-3">
                      <div className="flex items-start justify-between gap-2 text-xs text-[#CBD5E1]">
                        <div className="flex items-start gap-2">
                          <AlertCircle className="mt-0.5 h-3.5 w-3.5 text-amber-300 shrink-0" />
                          <span className="text-[#9BAAC4] leading-relaxed">
                            {releaseInfo.configured
                              ? 'Nessun file .apk pubblicato nelle GitHub Releases configurate.'
                              : 'Release APK non ancora collegata. Usa il link diretto qui sotto dopo aver collegato GitHub o inserito l’URL della Release.'}
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() => void checkRelease(savedSource, true)}
                          className="rounded p-1 text-[#9BAAC4] hover:bg-white/10 hover:text-white cursor-pointer shrink-0"
                          title="Ricontrolla disponibilità APK"
                          aria-label="Ricontrolla disponibilità APK"
                        >
                          <RefreshCw className="h-3.5 w-3.5" />
                        </button>
                      </div>

                      <div className="space-y-1">
                        <label
                          htmlFor="modal-apk-direct-link"
                          className="block text-[11px] font-medium text-[#CBD5E1]"
                        >
                          Link diretto download e installazione APK (Android):
                        </label>
                        <div className="flex items-center gap-1.5">
                          <input
                            id="modal-apk-direct-link"
                            type="text"
                            readOnly
                            aria-label="Link diretto download APK Android"
                            value={directApkEndpointUrl}
                            onFocus={(e) => e.currentTarget.select()}
                            className="min-h-[38px] flex-1 min-w-0 rounded-lg border border-white/12 bg-[#0B0F19] px-2.5 py-1.5 font-mono text-[11px] text-[#CBD5E1] focus:border-[#4F6DF5] focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => void handleCopyApkLink(directApkEndpointUrl)}
                            className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#161E31] px-3 py-1.5 text-xs font-medium text-[#EDF1FA] hover:bg-[#1E2942] cursor-pointer whitespace-nowrap shrink-0"
                          >
                            {copiedApkLink ? (
                              <>
                                <Check className="h-3.5 w-3.5 text-emerald-400" />
                                <span className="text-emerald-300">Copiato</span>
                              </>
                            ) : (
                              <>
                                <Copy className="h-3.5 w-3.5 text-[#8CA4FF]" />
                                <span>Copia link</span>
                              </>
                            )}
                          </button>
                        </div>
                      </div>

                      <div className="flex flex-col sm:flex-row gap-2">
                        <a
                          href={directApkEndpointUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="flex-1 min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600/90 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-500 transition-colors"
                        >
                          <Download className="h-3.5 w-3.5 shrink-0" />
                          <span>Scarica e installa APK</span>
                        </a>
                        {isManager && (
                          <button
                            type="button"
                            onClick={handleOpenGithubInstallSection}
                            className="min-h-[38px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-white/15 bg-[#161E31] px-3 py-2 text-xs font-medium text-[#EDF1FA] hover:bg-[#1E2942] transition-colors cursor-pointer whitespace-nowrap"
                          >
                            <ExternalLink className="h-3.5 w-3.5 text-[#8CA4FF]" />
                            <span>Collega GitHub APK</span>
                          </button>
                        )}
                      </div>

                      <p className="text-[11px] leading-relaxed text-[#9BAAC4]">
                        Su Android: apri il link sopra per scaricare il file <span className="font-mono">.apk</span>, quindi toccalo e seleziona <strong>Installa</strong> (consentendo l’origine se richiesto).
                      </p>
                    </div>
                  )}

                  <p className="text-xs text-[#9BAAC4] leading-relaxed">
                    In alternativa, su Chrome/Edge apri il menu (⋮) e seleziona Installa app oppure Aggiungi a schermata Home.
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="mt-5 w-full rounded-xl bg-[#4F6DF5] py-2.5 text-sm font-medium text-white hover:bg-[#5F7BFF] transition-colors cursor-pointer"
              >
                Ho capito
              </button>
            </div>
          </div>,
          document.body
        )}
    </>
  );
};

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    <div className="fixed bottom-20 lg:bottom-5 left-4 z-50 flex items-center gap-2.5 rounded-xl border border-amber-500/30 bg-[#1B1712] px-3.5 py-2 text-xs font-medium text-amber-200 shadow-lg">
      <WifiOff className="h-4 w-4 shrink-0 text-amber-400" />
      <span>Modalità offline attiva — memoria locale e codice disponibili</span>
    </div>
  );
};
