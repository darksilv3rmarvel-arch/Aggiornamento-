import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  FolderGit2,
  KeyRound,
  Loader2,
  LogOut,
  RefreshCw,
  Rocket,
  ShieldCheck,
  UserCheck,
  UserPlus,
} from 'lucide-react';
import { apiUrl, isNativeAndroid } from '../utils/platform';
import { authorizedFetch } from '../utils/authFetch';
import { copyTextToClipboard } from '../hooks/useAndroidApkRelease';

interface GithubUserInfo {
  login: string;
  name: string | null;
  avatarUrl: string | null;
  htmlUrl: string;
  email: string | null;
}

interface GithubStatusResponse {
  oauthConfigured: boolean;
  callbackUrl: string;
  hasEnvReleaseToken: boolean;
  hasEnvSyncToken?: boolean;
  configuredEnvRepo: string | null;
  workspaceGitConnected: boolean;
  connected: boolean;
  user: GithubUserInfo | null;
  scope: string | null;
  visibility: 'private' | 'public' | null;
}

interface ProvisionResult {
  ok: boolean;
  repoCreatedNow: boolean;
  fullName: string;
  repoUrl: string;
  actionsUrl: string;
  releasesUrl: string;
  defaultBranch: string;
  isPrivate: boolean;
  uploadedFilesCount: number;
  apiBaseVarConfigured: boolean;
  buildTriggered: boolean;
}

interface GithubNovaConnectorProps {
  onRepoLinked: (repoFullName: string) => void;
  onSessionTokenChange?: (token: string | null) => void;
}

export const GithubNovaConnector: React.FC<GithubNovaConnectorProps> = ({
  onRepoLinked,
  onSessionTokenChange,
}) => {
  const nativeAndroid = isNativeAndroid();

  // Opaque server-verified session token held ONLY in React memory (never persisted in localStorage)
  const [sessionToken, setSessionToken] = useState<string | null>(null);
  useEffect(() => {
    onSessionTokenChange?.(sessionToken);
  }, [sessionToken, onSessionTokenChange]);
  const [status, setStatus] = useState<GithubStatusResponse | null>(null);
  const [isLoadingStatus, setIsLoadingStatus] = useState(!nativeAndroid);
  const [isExpanded, setIsExpanded] = useState(false);

  const [visibility, setVisibility] = useState<'public' | 'private'>('public');
  const [loginHint, setLoginHint] = useState('darksilv3rmarvel-arch');
  const [isConnecting, setIsConnecting] = useState(false);
  const [confirmedAccount, setConfirmedAccount] = useState(false);
  const [triggerFirstBuild, setTriggerFirstBuild] = useState(true);
  const [isProvisioning, setIsProvisioning] = useState(false);

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [provisionResult, setProvisionResult] = useState<ProvisionResult | null>(null);
  const [copiedCallback, setCopiedCallback] = useState(false);
  const [copiedSecretName, setCopiedSecretName] = useState(false);
  const [showSignupGuide, setShowSignupGuide] = useState(false);

  const fetchStatus = useCallback(
    async (overrideToken?: string | null) => {
      if (nativeAndroid) return;
      const tokenToUse = overrideToken !== undefined ? overrideToken : sessionToken;
      setIsLoadingStatus(true);
      try {
        const resp = await authorizedFetch(apiUrl('/api/github/status'), {
          cache: 'no-store',
          headers: tokenToUse ? { 'X-GitHub-Session': tokenToUse } : undefined,
        });
        if (!resp.ok) {
          if (resp.status === 401 || resp.status === 403) {
            throw new Error(
              'Area riservata al ruolo MANAGER: accedi con l’account proprietario per gestire GitHub e le release.'
            );
          }
          throw new Error('Impossibile verificare lo stato GitHub sul server.');
        }
        const data = (await resp.json()) as GithubStatusResponse;
        setStatus(data);
        if (!data.connected && tokenToUse) {
          setSessionToken(null);
          setConfirmedAccount(false);
        }
      } catch (err) {
        setErrorMsg(
          err instanceof Error ? err.message : 'Errore durante la verifica dello stato GitHub.'
        );
      } finally {
        setIsLoadingStatus(false);
      }
    },
    [nativeAndroid, sessionToken]
  );

  useEffect(() => {
    if (nativeAndroid) return;
    void fetchStatus();
  }, [nativeAndroid, fetchStatus]);

  // Listen for postMessage from official GitHub OAuth popup
  useEffect(() => {
    const handleMessage = async (event: MessageEvent) => {
      let isTrustedOrigin = event.origin === window.location.origin;
      if (!isTrustedOrigin) {
        try {
          const parsedOrigin = new URL(event.origin);
          isTrustedOrigin =
            (parsedOrigin.protocol === 'https:' && parsedOrigin.hostname.endsWith('.run.app')) ||
            parsedOrigin.hostname === 'localhost' ||
            parsedOrigin.hostname === '127.0.0.1';
        } catch {
          isTrustedOrigin = false;
        }
      }
      if (!isTrustedOrigin) {
        return;
      }

      if (event.data?.type === 'GITHUB_OAUTH_ERROR') {
        setIsConnecting(false);
        setErrorMsg(
          typeof event.data.error === 'string'
            ? event.data.error
            : 'Autorizzazione GitHub non completata.'
        );
        return;
      }

      if (event.data?.type === 'GITHUB_OAUTH_SUCCESS' && typeof event.data.exchangeCode === 'string') {
        setErrorMsg(null);
        try {
          const exResp = await fetch(apiUrl('/api/github/auth/exchange'), {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ exchangeCode: event.data.exchangeCode }),
          });
          const exData = (await exResp.json()) as {
            sessionToken?: string;
            error?: string;
          };
          if (!exResp.ok || !exData.sessionToken) {
            throw new Error(exData.error || 'Impossibile completare la sessione GitHub.');
          }
          setSessionToken(exData.sessionToken);
          setConfirmedAccount(false);
          setProvisionResult(null);
          await fetchStatus(exData.sessionToken);
        } catch (err) {
          setErrorMsg(
            err instanceof Error ? err.message : 'Errore scambio sessione GitHub.'
          );
        } finally {
          setIsConnecting(false);
        }
      }
    };

    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, [fetchStatus]);

  const handleConnectGithub = async () => {
    setErrorMsg(null);
    setIsConnecting(true);
    try {
      const params = new URLSearchParams({ visibility });
      if (loginHint.trim()) {
        params.set('loginHint', loginHint.trim());
      }
      const resp = await authorizedFetch(apiUrl(`/api/github/auth/url?${params.toString()}`), {
        cache: 'no-store',
      });
      const data = (await resp.json()) as { url?: string; error?: string };
      if (!resp.ok || !data.url) {
        throw new Error(data.error || 'Impossibile avviare il collegamento ufficiale GitHub.');
      }

      const authWindow = window.open(data.url, 'nova_github_oauth', 'width=640,height=740');
      if (!authWindow) {
        setIsConnecting(false);
        setErrorMsg(
          'Il browser ha bloccato il popup di GitHub. Consenti i popup per questo sito e riprova.'
        );
      }
    } catch (err) {
      setIsConnecting(false);
      setErrorMsg(
        err instanceof Error ? err.message : 'Errore avvio autenticazione GitHub.'
      );
    }
  };

  const handleDisconnect = async () => {
    try {
      if (sessionToken) {
        await authorizedFetch(apiUrl('/api/github/logout'), {
          method: 'POST',
          headers: { 'X-GitHub-Session': sessionToken },
        });
      }
    } catch {
      // ignore logout network issues
    }
    setSessionToken(null);
    setConfirmedAccount(false);
    setProvisionResult(null);
    setErrorMsg(null);
    await fetchStatus(null);
  };

  const handleProvisionRepository = async () => {
    if (!sessionToken || !status?.user?.login || !confirmedAccount) return;
    setErrorMsg(null);
    setIsProvisioning(true);
    try {
      const resp = await authorizedFetch(apiUrl('/api/github/provision-repo'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-GitHub-Session': sessionToken,
        },
        body: JSON.stringify({
          confirmedLogin: status.user.login,
          repoName: 'Aggiornamento-',
          visibility,
          triggerFirstBuild,
        }),
      });
      const data = (await resp.json()) as ProvisionResult & { error?: string };
      if (!resp.ok || !data.ok) {
        throw new Error(data.error || 'Creazione o configurazione di Aggiornamento- non riuscita.');
      }
      setProvisionResult(data);
      onRepoLinked(data.fullName);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Errore durante la creazione di Aggiornamento-.'
      );
    } finally {
      setIsProvisioning(false);
    }
  };

  const handleSyncAndBuildWithToken = async () => {
    setErrorMsg(null);
    setIsProvisioning(true);
    try {
      const resp = await authorizedFetch(apiUrl('/api/github/sync-and-build'), {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(sessionToken ? { 'X-GitHub-Session': sessionToken } : {}),
        },
        body: JSON.stringify({ triggerBuild: true }),
      });
      const data = (await resp.json()) as ProvisionResult & { error?: string };
      if (!resp.ok || !data.ok) {
        throw new Error(
          data.error || 'Sincronizzazione o avvio della build APK su GitHub non riuscito.'
        );
      }
      setProvisionResult(data);
      onRepoLinked(data.fullName);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Errore durante la sincronizzazione e compilazione APK.'
      );
    } finally {
      setIsProvisioning(false);
    }
  };

  const handleCopyCallback = async (callbackUrl: string) => {
    const ok = await copyTextToClipboard(callbackUrl);
    if (!ok) return;
    setCopiedCallback(true);
    window.setTimeout(() => setCopiedCallback(false), 2200);
  };

  const handleCopySecretName = async () => {
    const ok = await copyTextToClipboard('GITHUB_SYNC_TOKEN');
    if (!ok) return;
    setCopiedSecretName(true);
    window.setTimeout(() => setCopiedSecretName(false), 2200);
  };

  const requestedScopesLabel =
    visibility === 'public'
      ? 'public_repo, workflow, read:user (solo repository pubblico + GitHub Actions APK)'
      : 'repo, workflow, read:user (repository privato + GitHub Actions APK)';

  if (nativeAndroid) {
    return null;
  }

  return (
    <div className="rounded-2xl border border-white/10 bg-[#0E1420] p-4 sm:p-5 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start gap-3">
          <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-[#161E31] text-[#8CA4FF] shrink-0">
            <FolderGit2 className="h-5 w-5" />
          </span>
          <div>
            <h3 className="text-sm sm:text-base font-semibold text-[#EDF1FA]">
              Collegamento account GitHub dedicato &amp; repository Aggiornamento-
            </h3>
            <p className="mt-0.5 text-xs text-[#9BAAC4]">
              {isLoadingStatus
                ? 'Verifica stato collegamento GitHub su Studio in corso...'
                : status?.connected && status.user
                  ? `Account autenticato per questa sessione: @${status.user.login} (in attesa di conferma o pronto)`
                  : 'Verifica completata: nessun account GitHub risulta collegato automaticamente a Studio.'}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setIsExpanded((prev) => !prev)}
          className="self-start sm:self-auto inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-white/12 bg-[#161E31] px-3.5 py-2 text-xs font-medium text-[#EDF1FA] hover:border-[#4F6DF5]/50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <span>{isExpanded ? 'Nascondi procedura GitHub' : 'Gestisci account GitHub & APK'}</span>
          {isExpanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
        </button>
      </div>

      {isExpanded && (
        <div className="space-y-4 border-t border-white/8 pt-4">
          {/* Verification & Account Separation Guardrail */}
          <div className="rounded-xl border border-[#4F6DF5]/30 bg-[#121826] p-3.5 text-xs leading-relaxed text-[#CBD5E1] space-y-1.5">
            <div className="flex items-start gap-2">
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#8CA4FF]" />
              <div>
                <p className="font-semibold text-[#EDF1FA]">
                  Protezione doppio account GitHub attiva
                </p>
                <p className="mt-0.5 text-[#9BAAC4]">
                  {status?.workspaceGitConnected === false
                    ? 'In questo ambiente non è presente alcun account GitHub collegato né remoto Git salvato. '
                    : ''}
                  NOVA non utilizzerà mai automaticamente altri account GitHub usati per altri progetti: potrai scegliere, verificare e confermare esplicitamente l’account dedicato prima che venga creato <span className="font-mono text-[#EDF1FA]">Aggiornamento-</span>. Nessuna password o codice verrà mai chiesto in chat.
                </p>
              </div>
            </div>
          </div>

          {errorMsg && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-500/35 bg-rose-950/30 px-3.5 py-2.5 text-xs text-rose-100">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Step 1: Guided New Dedicated GitHub Account Creation */}
          <div className="rounded-xl border border-white/10 bg-[#121826] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <UserPlus className="h-4 w-4 text-[#8CA4FF]" />
                <span className="text-xs font-semibold text-[#EDF1FA]">
                  1. Non hai ancora un account GitHub dedicato a NOVA?
                </span>
              </div>
              <button
                type="button"
                onClick={() => setShowSignupGuide((v) => !v)}
                className="text-xs font-medium text-[#8CA4FF] hover:text-white cursor-pointer"
              >
                {showSignupGuide ? 'Nascondi guida' : 'Mostra guida passo passo'}
              </button>
            </div>

            {showSignupGuide && (
              <ol className="space-y-2 text-xs leading-relaxed text-[#AAB8CE] border-t border-white/8 pt-3">
                <li>
                  1. Apri la pagina ufficiale di registrazione GitHub in una{' '}
                  <strong className="text-[#EDF1FA]">finestra privata / incognito</strong> del browser (così non interferisce con il tuo altro account GitHub già connesso).
                </li>
                <li>
                  2. Registra il nuovo account dedicato (es. usando un indirizzo email dedicato o separato) e completa la verifica direttamente su GitHub.
                </li>
                <li>
                  3. Dopo la conferma dell’account su GitHub, torna qui sotto per collegarlo tramite{' '}
                  <strong className="text-[#EDF1FA]">OAuth ufficiale GitHub</strong>: nessuna password passerà da questa chat.
                </li>
                <li className="pt-1">
                  <a
                    href="https://github.com/signup"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/12 bg-[#161E31] px-3 py-1.5 text-xs font-medium text-[#EDF1FA] hover:bg-[#1E2942]"
                  >
                    <ExternalLink className="h-3.5 w-3.5 text-[#8CA4FF]" />
                    <span>Apri registrazione ufficiale GitHub</span>
                  </a>
                </li>
              </ol>
            )}
          </div>

          {/* Step 2 & 3: Either Connected Account Confirmation OR Official OAuth Connect / Setup */}
          {status?.connected && status.user ? (
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-950/15 p-4 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  {status.user.avatarUrl ? (
                    <img
                      src={status.user.avatarUrl}
                      alt={status.user.login}
                      className="h-10 w-10 rounded-full border border-white/15"
                    />
                  ) : (
                    <span className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-emerald-500/20 text-emerald-300">
                      <UserCheck className="h-5 w-5" />
                    </span>
                  )}
                  <div>
                    <p className="text-xs font-semibold text-emerald-100">
                      Account autenticato: @{status.user.login}
                      {status.user.name ? ` (${status.user.name})` : ''}
                    </p>
                    <p className="text-[11px] text-emerald-200/80">
                      Permessi autorizzati: <span className="font-mono">{status.scope}</span>
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => void handleDisconnect()}
                  className="self-start sm:self-auto inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-white/15 bg-[#121826] px-3 py-1.5 text-xs font-medium text-[#CBD5E1] hover:bg-[#1A243B] hover:text-white cursor-pointer"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span>Cambia account / Disconnetti</span>
                </button>
              </div>

              {/* Explicit Confirmation Step Before Creating Repo */}
              <div className="rounded-xl border border-white/10 bg-[#0E1420] p-3.5 space-y-3">
                <label className="flex items-start gap-2.5 text-xs text-[#EDF1FA] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={confirmedAccount}
                    onChange={(e) => setConfirmedAccount(e.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-[#4F6DF5]"
                  />
                  <span>
                    Confermo esplicitamente che <strong className="font-mono">@{status.user.login}</strong> è l’account GitHub dedicato a NOVA e voglio creare/configurare su questo account il repository <strong className="font-mono">Aggiornamento-</strong>.
                  </span>
                </label>

                <label className="flex items-start gap-2.5 text-xs text-[#AAB8CE] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={triggerFirstBuild}
                    onChange={(e) => setTriggerFirstBuild(e.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-[#4F6DF5]"
                  />
                  <span>
                    Avvia automaticamente la prima build APK su GitHub Actions con pubblicazione nella GitHub Release iniziale.
                  </span>
                </label>

                <button
                  type="button"
                  disabled={!confirmedAccount || isProvisioning}
                  onClick={() => void handleProvisionRepository()}
                  className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
                >
                  {isProvisioning ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>Creazione repository Aggiornamento- e workflow APK...</span>
                    </>
                  ) : (
                    <>
                      <Rocket className="h-4 w-4" />
                      <span>Crea Aggiornamento- e configura GitHub Actions APK</span>
                    </>
                  )}
                </button>
              </div>

              {provisionResult && (
                <div className="rounded-xl border border-emerald-500/40 bg-[#0E1420] p-4 space-y-2.5 text-xs text-emerald-100">
                  <div className="flex items-center gap-2 font-semibold">
                    <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
                    <span>
                      Repository {provisionResult.fullName}{' '}
                      {provisionResult.repoCreatedNow ? 'creato' : 'aggiornato'} con successo ({provisionResult.uploadedFilesCount} file caricati)!
                    </span>
                  </div>
                  <p className="text-[#AAB8CE]">
                    {provisionResult.buildTriggered
                      ? 'La prima build APK è stata avviata su GitHub Actions: appena termina (circa 3-5 minuti), la Release apparirà automaticamente nella sezione "Android · File APK" qui sopra.'
                      : 'Workflow Android e distribuzione Release pronti su GitHub Actions. Avvia la build dal tab Actions quando preferisci.'}
                  </p>
                  <div className="flex flex-wrap gap-2 pt-1">
                    <a
                      href={provisionResult.repoUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-white/12 bg-[#161E31] px-3 py-1.5 font-medium text-[#EDF1FA] hover:bg-[#1E2942]"
                    >
                      <ExternalLink className="h-3.5 w-3.5 text-[#8CA4FF]" />
                      <span>Repository</span>
                    </a>
                    <a
                      href={provisionResult.actionsUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-white/12 bg-[#161E31] px-3 py-1.5 font-medium text-[#EDF1FA] hover:bg-[#1E2942]"
                    >
                      <ExternalLink className="h-3.5 w-3.5 text-[#8CA4FF]" />
                      <span>GitHub Actions APK</span>
                    </a>
                    <a
                      href={provisionResult.releasesUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-white/12 bg-[#161E31] px-3 py-1.5 font-medium text-[#EDF1FA] hover:bg-[#1E2942]"
                    >
                      <ExternalLink className="h-3.5 w-3.5 text-emerald-400" />
                      <span>Releases APK</span>
                    </a>
                  </div>
                </div>
              )}
            </div>
          ) : (
            <div className="rounded-xl border border-white/10 bg-[#121826] p-4 space-y-4">
              <div className="space-y-2">
                <p className="text-xs font-semibold text-[#EDF1FA]">
                  2. Scegli visibilità e autorizzazioni minime per Aggiornamento-
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setVisibility('public')}
                    className={`rounded-xl border p-3 text-left text-xs transition-colors cursor-pointer ${
                      visibility === 'public'
                        ? 'border-[#4F6DF5] bg-[#4F6DF5]/15 text-[#EDF1FA]'
                        : 'border-white/10 bg-[#0E1420] text-[#9BAAC4] hover:border-white/25'
                    }`}
                  >
                    <p className="font-semibold">Repository pubblico (Consigliato per download APK)</p>
                    <p className="mt-1 text-[11px] opacity-85">
                      Permette di scaricare l’APK direttamente sul telefono dal link senza login GitHub. Scope: <span className="font-mono">public_repo, workflow, read:user</span>.
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setVisibility('private')}
                    className={`rounded-xl border p-3 text-left text-xs transition-colors cursor-pointer ${
                      visibility === 'private'
                        ? 'border-[#4F6DF5] bg-[#4F6DF5]/15 text-[#EDF1FA]'
                        : 'border-white/10 bg-[#0E1420] text-[#9BAAC4] hover:border-white/25'
                    }`}
                  >
                    <p className="font-semibold">Repository privato</p>
                    <p className="mt-1 text-[11px] opacity-85">
                      Codice sorgente privato; per scaricare l’APK da Android servirà accesso al tuo account GitHub o token Release. Scope: <span className="font-mono">repo, workflow, read:user</span>.
                    </p>
                  </button>
                </div>

                <p className="text-[11px] text-[#9BAAC4]">
                  Permessi richiesti: <span className="font-mono text-[#CBD5E1]">{requestedScopesLabel}</span>
                </p>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="github-login-hint" className="block text-xs font-medium text-[#CBD5E1]">
                  Username del tuo account GitHub dedicato (opzionale, per evitare selezioni errate)
                </label>
                <input
                  id="github-login-hint"
                  type="text"
                  value={loginHint}
                  onChange={(e) => setLoginHint(e.target.value)}
                  placeholder="Es. mario-nova-mobile"
                  className="min-h-[42px] w-full rounded-xl border border-white/12 bg-[#0E1420] px-3.5 py-2 text-xs text-[#EDF1FA] placeholder:text-[#64748B] focus:border-[#4F6DF5] focus:outline-none"
                />
              </div>

              {status?.hasEnvSyncToken && (
                <div className="rounded-xl border border-emerald-500/35 bg-emerald-950/20 p-4 space-y-3 text-xs text-emerald-100">
                  <div className="flex items-start gap-2">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
                    <div>
                      <p className="font-semibold">
                        Token server GitHub rilevato per {status.configuredEnvRepo || 'darksilv3rmarvel-arch/Aggiornamento-'}
                      </p>
                      <p className="mt-0.5 text-emerald-100/80">
                        Puoi caricare subito tutti i file estratti di NOVA sul repository e avviare la prima compilazione APK con pubblicazione nella Release.
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={isProvisioning}
                    onClick={() => void handleSyncAndBuildWithToken()}
                    className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-50 transition-colors cursor-pointer"
                  >
                    {isProvisioning ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        <span>Caricamento file e avvio build APK...</span>
                      </>
                    ) : (
                      <>
                        <Rocket className="h-4 w-4" />
                        <span>Carica progetto su Aggiornamento- e avvia build APK</span>
                      </>
                    )}
                  </button>
                  {provisionResult && (
                    <div className="pt-1 flex flex-wrap gap-2">
                      <a
                        href={provisionResult.repoUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-lg border border-white/12 bg-[#161E31] px-3 py-1.5 font-medium text-[#EDF1FA] hover:bg-[#1E2942]"
                      >
                        <ExternalLink className="h-3.5 w-3.5 text-[#8CA4FF]" />
                        <span>Repository ({provisionResult.uploadedFilesCount} file)</span>
                      </a>
                      <a
                        href={provisionResult.actionsUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-lg border border-white/12 bg-[#161E31] px-3 py-1.5 font-medium text-[#EDF1FA] hover:bg-[#1E2942]"
                      >
                        <ExternalLink className="h-3.5 w-3.5 text-[#8CA4FF]" />
                        <span>GitHub Actions APK</span>
                      </a>
                      <a
                        href={provisionResult.releasesUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-lg border border-white/12 bg-[#161E31] px-3 py-1.5 font-medium text-[#EDF1FA] hover:bg-[#1E2942]"
                      >
                        <ExternalLink className="h-3.5 w-3.5 text-emerald-400" />
                        <span>Releases APK</span>
                      </a>
                    </div>
                  )}
                </div>
              )}

              {status?.oauthConfigured ? (
                <button
                  type="button"
                  disabled={isConnecting}
                  onClick={() => void handleConnectGithub()}
                  className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#4F6DF5] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#5F7BFF] disabled:opacity-60 transition-colors cursor-pointer"
                >
                  {isConnecting ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      <span>Autorizzazione ufficiale GitHub in corso...</span>
                    </>
                  ) : (
                    <>
                      <KeyRound className="h-4 w-4" />
                      <span>Collega account GitHub ufficiale (OAuth)</span>
                    </>
                  )}
                </button>
              ) : (
                <div className="rounded-xl border border-amber-500/30 bg-amber-950/20 p-4 space-y-3 text-xs text-amber-100">
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2">
                      <KeyRound className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
                      <div>
                        <p className="font-semibold">
                          Collega in 1 passaggio con Token GitHub (oppure OAuth App) in Studio Secrets
                        </p>
                        <p className="mt-0.5 text-amber-100/80">
                          Metodo più rapido: crea su GitHub un <strong>Fine-grained Personal Access Token</strong> solo su <code className="font-mono">Aggiornamento-</code> con permessi <code className="font-mono">Contents: Read &amp; Write</code>, <code className="font-mono">Workflows: Read &amp; Write</code> e <code className="font-mono">Actions: Read &amp; Write</code>, salvalo in AI Studio → Settings → Secrets come <code className="font-mono">GITHUB_SYNC_TOKEN</code> e premi <strong>Ricontrolla</strong>. In alternativa puoi configurare OAuth con <code className="font-mono">GITHUB_CLIENT_ID</code> e <code className="font-mono">GITHUB_CLIENT_SECRET</code>:
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void fetchStatus()}
                      className="inline-flex items-center gap-1 rounded-lg border border-amber-400/30 bg-[#121826] px-2.5 py-1 text-[11px] font-medium text-[#EDF1FA] hover:bg-[#1A243B] cursor-pointer shrink-0"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      <span>Ricontrolla</span>
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    <a
                      href="https://github.com/settings/personal-access-tokens/new?name=nova-android-sync&description=NOVA+AI+Android+Sync+and+APK+Build"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg bg-[#4F6DF5] px-3.5 py-1.5 font-semibold text-white hover:bg-[#5F7BFF]"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                      <span>1. Crea Token su GitHub</span>
                    </a>
                    <button
                      type="button"
                      onClick={() => void handleCopySecretName()}
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-white/15 bg-[#161E31] px-3 py-1.5 font-medium text-[#EDF1FA] hover:bg-[#1E2942] cursor-pointer"
                    >
                      {copiedSecretName ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-emerald-400" />
                          <span className="text-emerald-300">Copiato: GITHUB_SYNC_TOKEN</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5 text-[#8CA4FF]" />
                          <span>2. Copia nome Secret: GITHUB_SYNC_TOKEN</span>
                        </>
                      )}
                    </button>
                    <a
                      href="https://aistudio.google.com/"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-amber-400/40 bg-amber-500/15 px-3.5 py-1.5 font-semibold text-amber-100 hover:bg-amber-500/25"
                    >
                      <ExternalLink className="h-3.5 w-3.5 text-amber-300" />
                      <span>3. Apri Google AI Studio (Settings → Secrets)</span>
                    </a>
                  </div>

                  {status?.callbackUrl && (
                    <div className="space-y-1.5">
                      <span className="block text-[11px] font-medium text-amber-200/90">
                        Authorization callback URL esatto da copiare su GitHub Developer Settings:
                      </span>
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          readOnly
                          value={status.callbackUrl}
                          onFocus={(e) => e.currentTarget.select()}
                          className="min-h-[38px] flex-1 min-w-0 rounded-lg border border-white/15 bg-[#0B0F19] px-3 py-1.5 font-mono text-[11px] text-[#EDF1FA]"
                        />
                        <button
                          type="button"
                          onClick={() => void handleCopyCallback(status.callbackUrl)}
                          className="min-h-[38px] inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#161E31] px-3 py-1.5 text-xs font-medium text-[#EDF1FA] hover:bg-[#1E2942] cursor-pointer shrink-0"
                        >
                          {copiedCallback ? (
                            <>
                              <Check className="h-3.5 w-3.5 text-emerald-400" />
                              <span className="text-emerald-300">Copiato</span>
                            </>
                          ) : (
                            <>
                              <Copy className="h-3.5 w-3.5 text-[#8CA4FF]" />
                              <span>Copia</span>
                            </>
                          )}
                        </button>
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    <a
                      href="https://github.com/settings/developers"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-[#161E31] px-3 py-1.5 font-medium text-[#EDF1FA] hover:bg-[#1E2942]"
                    >
                      <ExternalLink className="h-3.5 w-3.5 text-[#8CA4FF]" />
                      <span>Apri GitHub Developer Settings</span>
                    </a>
                    <span className="text-[11px] text-amber-200/80">
                      Variabili richieste: <code className="font-mono">GITHUB_CLIENT_ID</code> e{' '}
                      <code className="font-mono">GITHUB_CLIENT_SECRET</code>
                    </span>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
