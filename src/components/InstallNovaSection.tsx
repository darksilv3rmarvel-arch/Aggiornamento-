import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Compass,
  Copy,
  Download,
  ExternalLink,
  Loader2,
  PlusSquare,
  RefreshCw,
  Settings2,
  Share,
  ShieldAlert,
  Smartphone,
} from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';
import {
  buildDirectApkEndpointUrl,
  copyTextToClipboard,
  useAndroidApkRelease,
} from '../hooks/useAndroidApkRelease';
import { formatCloudBytes } from '../utils/cloudWeight';
import { isNativeAndroid } from '../utils/platform';
import { GithubNovaConnector } from './GithubNovaConnector';

interface InstallNovaSectionProps {
  isManager?: boolean;
}

export const InstallNovaSection: React.FC<InstallNovaSectionProps> = ({ isManager = false }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const runningNativeAndroid = isNativeAndroid();

  const { savedSource, isChecking, releaseInfo, checkRelease, saveReleaseSource } =
    useAndroidApkRelease();
  const [sourceInput, setSourceInput] = useState<string>(savedSource);
  const [showSourceConfig, setShowSourceConfig] = useState(false);
  const [copiedApkLink, setCopiedApkLink] = useState(false);

  const [showSafariSteps, setShowSafariSteps] = useState(isIOS);
  const [pwaInstalledFeedback, setPwaInstalledFeedback] = useState(false);

  useEffect(() => {
    setSourceInput(savedSource);
  }, [savedSource]);

  useEffect(() => {
    if (isIOS) setShowSafariSteps(true);
  }, [isIOS]);

  const handleSaveSource = (e: React.FormEvent) => {
    e.preventDefault();
    saveReleaseSource(sourceInput);
    setShowSourceConfig(false);
  };

  const handleCopyApkLink = async (url: string) => {
    const ok = await copyTextToClipboard(url);
    if (!ok) return;
    setCopiedApkLink(true);
    window.setTimeout(() => setCopiedApkLink(false), 2200);
  };

  const handleTriggerPwaInstall = async () => {
    if (isInstallable) {
      const ok = await install();
      if (ok) setPwaInstalledFeedback(true);
      return;
    }
    setShowSafariSteps((prev) => !prev);
  };

  const renderAndroidStatusText = () => {
    if (isChecking) {
      return 'Verifica della GitHub Release Android in corso...';
    }
    if (!releaseInfo.configured) {
      return 'Nessuna versione APK ancora collegata. Configura il repository GitHub (es. utente/nova-ai) o l’URL della Release quando hai generato il primo APK.';
    }
    if (releaseInfo.available && releaseInfo.verified && releaseInfo.downloadUrl) {
      return `Versione disponibile: ${releaseInfo.version || 'Pubblicata e verificata'}${
        releaseInfo.sizeBytes ? ` · ${formatCloudBytes(releaseInfo.sizeBytes)}` : ''
      }${
        releaseInfo.publishedAt
          ? ` · ${new Date(releaseInfo.publishedAt).toLocaleDateString('it-IT')}`
          : ''
      }`;
    }
    if (releaseInfo.reason === 'no_release_yet') {
      return `Repository collegato (${savedSource || 'darksilv3rmarvel-arch/Aggiornamento-'}), ma nessuna Release APK è ancora pubblicata. Carica i file di NOVA nel repository e avvia GitHub Actions → Build NOVA AI Android APK (con create_release: true).`;
    }
    if (releaseInfo.reason === 'no_apk_asset') {
      return `Release trovata (${releaseInfo.version || 'senza tag'}), ma nessun file .apk allegato è stato individuato.`;
    }
    if (releaseInfo.reason === 'auth_or_rate_limited') {
      return 'Repository privato o non accessibile pubblicamente: verifica che la Release sia raggiungibile o configura GITHUB_RELEASE_TOKEN sul server.';
    }
    if (
      releaseInfo.reason === 'invalid_url' ||
      releaseInfo.reason === 'https_required' ||
      releaseInfo.reason === 'unsupported_host'
    ) {
      return 'Collegamento non valido: inserisci owner/repository GitHub oppure un URL HTTPS valido di GitHub Releases.';
    }
    return 'Nessuna versione APK verificata disponibile al momento.';
  };

  return (
    <section
      id="installa-nova"
      aria-labelledby="installa-nova-title"
      className="rounded-2xl border border-white/10 bg-[#121826] p-5 sm:p-7 space-y-6"
    >
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wider text-[#8CA4FF]">
            INSTALLA NOVA
          </p>
          <h2 id="installa-nova-title" className="mt-1 text-xl sm:text-2xl font-semibold text-[#EDF1FA]">
            Installa NOVA su Android e iPhone
          </h2>
          <p className="mt-1 text-sm text-[#9BAAC4]">
            Scarica l’applicazione Android verificata dalle GitHub Releases oppure aggiungi NOVA alla schermata Home di iPhone tramite Safari PWA.
          </p>
        </div>

        {isManager && (
          <button
            type="button"
            onClick={() => setShowSourceConfig((v) => !v)}
            className="self-start sm:self-auto inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-white/12 bg-[#161E31] px-3.5 py-2 text-xs font-medium text-[#CBD5E1] hover:border-[#4F6DF5]/50 hover:text-white transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Settings2 className="h-4 w-4 text-[#8CA4FF]" />
            <span>{showSourceConfig ? 'Chiudi configurazione APK' : 'Configura collegamento APK'}</span>
          </button>
        )}
      </div>

      {/* Runtime Configuration Drawer for Android APK GitHub Release Source (Manager only) */}
      {isManager && showSourceConfig && (
        <form
          onSubmit={handleSaveSource}
          className="rounded-xl border border-[#4F6DF5]/35 bg-[#0E1420] p-4 space-y-3"
        >
          <div>
            <label htmlFor="nova-apk-source" className="block text-xs font-semibold text-[#EDF1FA]">
              Repository GitHub o URL GitHub Release (.apk)
            </label>
            <p className="mt-0.5 text-xs text-[#9BAAC4]">
              Inserisci <span className="font-mono text-[#CBD5E1]">proprietario/repository</span> (es. <span className="font-mono text-[#CBD5E1]">utente/nova-ai</span>) oppure l’URL HTTPS della Release GitHub. Il salvataggio è immediato senza modificare il codice.
            </p>
          </div>

          <div className="flex flex-col sm:flex-row gap-2.5">
            <input
              id="nova-apk-source"
              type="text"
              value={sourceInput}
              onChange={(e) => setSourceInput(e.target.value)}
              placeholder="Es. utente/nova-ai oppure https://github.com/utente/nova-ai/releases/latest"
              className="min-h-[44px] flex-1 rounded-xl border border-white/12 bg-[#121826] px-3.5 py-2 text-sm text-[#EDF1FA] placeholder:text-[#64748B] focus:border-[#4F6DF5] focus:outline-none"
            />
            <button
              type="submit"
              className="min-h-[44px] rounded-xl bg-[#4F6DF5] px-4 py-2 text-sm font-semibold text-white hover:bg-[#5F7BFF] transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              Salva e verifica
            </button>
          </div>
        </form>
      )}

      {/* Two Clear Side-by-Side Platform Options */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* ANDROID APK CARD */}
        <article className="flex flex-col justify-between rounded-2xl border border-white/10 bg-[#0E1420] p-5 space-y-4">
          <div className="space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-300 shrink-0">
                  <Smartphone className="h-5 w-5" />
                </span>
                <div>
                  <h3 className="text-base font-semibold text-[#EDF1FA]">Android · File APK</h3>
                  <p className="text-xs text-[#9BAAC4]">
                    Distribuzione diretta dalla GitHub Release più recente
                  </p>
                </div>
              </div>

              {savedSource && (
                <button
                  type="button"
                  onClick={() => void checkRelease(savedSource, true)}
                  disabled={isChecking}
                  className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-white/10 bg-[#161E31] px-2.5 py-1 text-xs text-[#CBD5E1] hover:bg-[#1E2942] disabled:opacity-50 cursor-pointer shrink-0"
                  title="Ricontrolla ultima versione disponibile"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${isChecking ? 'animate-spin' : ''}`} />
                  <span>Verifica</span>
                </button>
              )}
            </div>

            {/* Verified Version Status Box */}
            <div
              className={`rounded-xl border px-3.5 py-3 text-xs leading-relaxed ${
                releaseInfo.available && releaseInfo.verified
                  ? 'border-emerald-500/35 bg-emerald-950/25 text-emerald-100'
                  : 'border-white/10 bg-[#121826] text-[#AAB8CE]'
              }`}
            >
              <div className="flex items-start gap-2">
                {isChecking ? (
                  <Loader2 className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-[#8CA4FF]" />
                ) : releaseInfo.available && releaseInfo.verified ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                ) : (
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
                )}
                <div className="min-w-0">
                  <p className="font-medium">{renderAndroidStatusText()}</p>
                  {releaseInfo.available && releaseInfo.assetName && (
                    <p className="mt-1 font-mono text-[11px] text-emerald-200/80 truncate">
                      Pacchetto: {releaseInfo.assetName}
                    </p>
                  )}
                  {releaseInfo.available &&
                    releaseInfo.version &&
                    typeof __NOVA_APP_VERSION__ === 'string' &&
                    !releaseInfo.version.includes(__NOVA_APP_VERSION__) && (
                      <p className="mt-1 text-[11px] text-amber-200/90">
                        Web/PWA attiva: v{__NOVA_APP_VERSION__} · APK su GitHub attualmente alla{' '}
                        {releaseInfo.version}. Il link sotto si aggiorna in automatico appena
                        viene compilato il nuovo APK da Area Manager → Aggiornamenti &amp; GitHub.
                      </p>
                    )}
                  {runningNativeAndroid && releaseInfo.available && releaseInfo.version && (
                    <p className="mt-1 text-[11px] text-[#9BAAC4]">
                      Stai già eseguendo l’app Android NOVA. Confronta la versione pubblicata ({releaseInfo.version}) prima di aggiornare.
                    </p>
                  )}
                </div>
              </div>
            </div>

            {/* Copyable Unified NOVA Domain Android APK Download Link */}
            {(() => {
              const androidDownloadLink = buildDirectApkEndpointUrl(savedSource);
              return (
                <div className="rounded-xl border border-white/10 bg-[#121826] p-3 space-y-2">
                  <label
                    htmlFor="install-section-apk-link"
                    className="block text-[11px] font-medium text-[#9BAAC4]"
                  >
                    Link ufficiale Android NOVA (si aggiorna automaticamente all’ultima versione APK)
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      id="install-section-apk-link"
                      type="text"
                      readOnly
                      value={androidDownloadLink}
                      onFocus={(e) => e.currentTarget.select()}
                      className="min-h-[40px] flex-1 min-w-0 rounded-lg border border-white/12 bg-[#0B0F19] px-3 py-1.5 font-mono text-xs text-[#CBD5E1] focus:border-[#4F6DF5] focus:outline-none"
                    />
                    <button
                      type="button"
                      onClick={() => void handleCopyApkLink(androidDownloadLink)}
                      className="min-h-[40px] inline-flex items-center gap-1.5 rounded-lg border border-white/12 bg-[#161E31] px-3.5 py-2 text-xs font-medium text-[#EDF1FA] hover:bg-[#1E2942] transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      {copiedApkLink ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-emerald-400" />
                          <span className="text-emerald-300">Link copiato</span>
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
              );
            })()}

            {/* Android Unknown Sources Permission Notice */}
            <div className="flex items-start gap-2 rounded-xl border border-amber-500/20 bg-amber-950/15 px-3.5 py-2.5 text-xs leading-relaxed text-amber-100/90">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
              <span>
                Durante l’installazione manuale, Android potrebbe richiedere l’autorizzazione a installare app dalla fonte utilizzata (es. browser o gestore file → «Consenti da questa origine»).
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            {releaseInfo.available && releaseInfo.verified && releaseInfo.downloadUrl ? (
              <a
                href={buildDirectApkEndpointUrl(savedSource)}
                download={releaseInfo.assetName || undefined}
                rel="noopener noreferrer"
                className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-500 transition-colors whitespace-nowrap"
              >
                <Download className="h-4 w-4 shrink-0" />
                <span>
                  Scarica APK Android{releaseInfo.version ? ` (${releaseInfo.version})` : ''}
                </span>
              </a>
            ) : (
              <button
                type="button"
                disabled
                aria-disabled="true"
                className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl border border-white/10 bg-[#161E31] px-4 py-2.5 text-sm font-medium text-[#7D8DA8] cursor-not-allowed whitespace-nowrap"
              >
                <Download className="h-4 w-4 shrink-0" />
                <span>APK non ancora disponibile</span>
              </button>
            )}

            {releaseInfo.available && releaseInfo.releasePageUrl && (
              <a
                href={releaseInfo.releasePageUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[44px] inline-flex items-center justify-center gap-1.5 rounded-xl border border-white/12 bg-[#161E31] px-3.5 py-2.5 text-xs font-medium text-[#CBD5E1] hover:bg-[#1E2942] hover:text-white transition-colors whitespace-nowrap"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                <span>Release</span>
              </a>
            )}
          </div>
        </article>

        {/* IPHONE SAFARI PWA CARD */}
        <article className="flex flex-col justify-between rounded-2xl border border-white/10 bg-[#0E1420] p-5 space-y-4">
          <div className="space-y-3">
            <div className="flex items-center gap-3">
              <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-[#4F6DF5]/15 text-[#8CA4FF] shrink-0">
                <Compass className="h-5 w-5" />
              </span>
              <div>
                <h3 className="text-base font-semibold text-[#EDF1FA]">
                  iPhone &amp; iPad · Web App Safari (PWA)
                </h3>
                <p className="text-xs text-[#9BAAC4]">
                  Installazione immediata alla schermata Home senza App Store
                </p>
              </div>
            </div>

            {isInstalled || pwaInstalledFeedback ? (
              <div className="rounded-xl border border-emerald-500/35 bg-emerald-950/25 px-3.5 py-3 text-xs text-emerald-100">
                <div className="flex items-center gap-2 font-medium">
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                  <span>NOVA risulta già installata come app autonoma su questo dispositivo.</span>
                </div>
              </div>
            ) : null}

            {(showSafariSteps || isIOS) && (
              <div className="rounded-xl border border-white/10 bg-[#121826] p-4 space-y-2.5">
                <p className="text-xs font-semibold text-[#EDF1FA]">
                  Come installare NOVA su iPhone (Safari):
                </p>
                <ol className="space-y-2 text-xs leading-relaxed text-[#AAB8CE]">
                  <li className="flex items-start gap-2.5">
                    <Share className="mt-0.5 h-4 w-4 shrink-0 text-[#6382FF]" />
                    <span>
                      1. Apri questa pagina in <strong>Safari</strong> e tocca il pulsante <strong>Condividi</strong> nella barra inferiore.
                    </span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <PlusSquare className="mt-0.5 h-4 w-4 shrink-0 text-[#6382FF]" />
                    <span>
                      2. Scorri il menu verso il basso e seleziona <strong>Aggiungi alla schermata Home</strong>.
                    </span>
                  </li>
                  <li className="flex items-start gap-2.5">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                    <span>
                      3. Tocca <strong>Aggiungi</strong> in alto a destra per avviare NOVA a schermo intero.
                    </span>
                  </li>
                </ol>
              </div>
            )}

            {!showSafariSteps && !isIOS && (
              <p className="rounded-xl border border-white/8 bg-[#121826] px-3.5 py-3 text-xs leading-relaxed text-[#9BAAC4]">
                Su iPhone e iPad NOVA utilizza esclusivamente la tecnologia Progressive Web App (PWA) tramite Safari: tocca il pulsante qui sotto per visualizzare i passaggi completi.
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <button
              type="button"
              onClick={() => void handleTriggerPwaInstall()}
              className="flex-1 min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#4F6DF5] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#5F7BFF] transition-colors cursor-pointer whitespace-nowrap"
            >
              {isInstallable ? (
                <>
                  <Download className="h-4 w-4 shrink-0" />
                  <span>Installa Web App (PWA)</span>
                </>
              ) : (
                <>
                  <Share className="h-4 w-4 shrink-0" />
                  <span>
                    {showSafariSteps
                      ? 'Nascondi istruzioni iPhone Safari'
                      : 'Installa su iPhone (Safari)'}
                  </span>
                </>
              )}
            </button>
          </div>
        </article>
      </div>

      {isManager && <GithubNovaConnector onRepoLinked={saveReleaseSource} />}
    </section>
  );
};
