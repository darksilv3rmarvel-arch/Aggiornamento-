import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  Code2,
  Download,
  ExternalLink,
  Eye,
  FileArchive,
  FileText,
  FolderCode,
  GitCommitHorizontal,
  History,
  Loader2,
  Lock,
  Play,
  RefreshCw,
  RotateCcw,
  Wand2,
} from 'lucide-react';
import type { CodeLanguage, CodeSnapshot, NovaBrain, NovaSavedFileEntry } from '../types/nova';
import { apiUrl, saveBlobFile } from '../utils/platform';
import { authorizedFetch } from '../utils/authFetch';
import {
  exportNovaProjectPdf,
  exportNovaProjectZip,
  fetchCombinedNovaSourceBundle,
} from '../utils/novaSourceExport';

interface CodeLabViewProps {
  brain: NovaBrain;
  isManager?: boolean;
  onUpdateCodeState: (patch: { code?: string; filename?: string; language?: CodeLanguage }) => void;
  onPushSnapshot: (snapshot: Omit<CodeSnapshot, 'id' | 'date'>) => void;
  onSavePrivateFile?: (params: {
    name: string;
    mimeType: string;
    data: string;
    encoding: 'utf8' | 'base64';
    source: NovaSavedFileEntry['source'];
  }) => Promise<unknown>;
}

const LANGUAGES: CodeLanguage[] = ['HTML', 'JavaScript', 'CSS', 'Python', 'JSON'];

export const CodeLabView: React.FC<CodeLabViewProps> = ({
  brain,
  isManager = false,
  onUpdateCodeState,
  onPushSnapshot,
  onSavePrivateFile,
}) => {
  const [aiPrompt, setAiPrompt] = useState('');
  const [isGenerating, setIsGenerating] = useState(false);
  const [aiMessage, setAiMessage] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [savedToast, setSavedToast] = useState(false);
  const [mobilePane, setMobilePane] = useState<'editor' | 'preview'>('editor');
  const [previewKey, setPreviewKey] = useState(0);

  const [bundleFileCount, setBundleFileCount] = useState<number | null>(null);
  const [bundleSyncedAt, setBundleSyncedAt] = useState<string | null>(null);
  const [isRefreshingBundle, setIsRefreshingBundle] = useState(false);
  const [exportingFullType, setExportingFullType] = useState<'zip' | 'pdf' | null>(null);
  const [fullExportFeedback, setFullExportFeedback] = useState<string | null>(null);

  const [autoSyncGithub, setAutoSyncGithub] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('NOVA_GITHUB_AUTOSYNC_ENABLED');
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });
  const [githubSyncRepo, setGithubSyncRepo] = useState<string | null>(null);
  const [githubHasSyncToken, setGithubHasSyncToken] = useState<boolean>(false);
  const [isSyncingGithub, setIsSyncingGithub] = useState(false);
  const [githubSyncStatus, setGithubSyncStatus] = useState<{
    kind: 'ok' | 'warn' | 'err';
    text: string;
    commitUrl?: string | null;
    commitSha?: string | null;
  } | null>(null);

  const toggleAutoSyncGithub = (enabled: boolean) => {
    setAutoSyncGithub(enabled);
    try {
      localStorage.setItem('NOVA_GITHUB_AUTOSYNC_ENABLED', String(enabled));
    } catch {
      // ignore storage failure
    }
  };

  const fetchGithubSyncStatus = useCallback(async () => {
    if (!isManager) return;
    try {
      const resp = await authorizedFetch(apiUrl('/api/github/sync-status'), {
        cache: 'no-store',
      });
      if (!resp.ok) return;
      const data = (await resp.json()) as {
        repo?: string;
        hasSyncToken?: boolean;
        lastSync?: {
          synced?: boolean;
          commitSha?: string | null;
          commitUrl?: string | null;
          message?: string;
        } | null;
      };
      if (data.repo) setGithubSyncRepo(data.repo);
      setGithubHasSyncToken(Boolean(data.hasSyncToken));
      if (data.lastSync?.commitSha && data.lastSync.message) {
        setGithubSyncStatus({
          kind: 'ok',
          text: data.lastSync.message,
          commitSha: data.lastSync.commitSha,
          commitUrl: data.lastSync.commitUrl || null,
        });
      }
    } catch {
      // non-fatal status check
    }
  }, [isManager]);

  const syncProjectCommitToGithub = useCallback(
    async (params: { filename: string; code: string; summary: string }) => {
      if (!isManager) return;
      setIsSyncingGithub(true);
      try {
        const resp = await authorizedFetch(apiUrl('/api/github/sync-commit'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(params),
        });
        const data = (await resp.json().catch(() => ({}))) as {
          ok?: boolean;
          synced?: boolean;
          reason?: string;
          repo?: string;
          commitSha?: string | null;
          commitUrl?: string | null;
          message?: string;
        };
        if (data.repo) setGithubSyncRepo(data.repo);

        if (!resp.ok || data.ok === false) {
          setGithubSyncStatus({
            kind: 'err',
            text: data.message || 'Errore durante il commit automatico su GitHub.',
          });
          return;
        }

        if (!data.synced) {
          setGithubHasSyncToken(false);
          setGithubSyncStatus({
            kind: 'warn',
            text:
              data.message ||
              'Imposta GITHUB_SYNC_TOKEN in AI Studio → Settings → Secrets per attivare i commit automatici su GitHub.',
          });
          return;
        }

        setGithubHasSyncToken(true);
        setGithubSyncStatus({
          kind: 'ok',
          text: data.message || 'Commit eseguito su GitHub.',
          commitSha: data.commitSha || null,
          commitUrl: data.commitUrl || null,
        });
      } catch (err) {
        setGithubSyncStatus({
          kind: 'err',
          text:
            err instanceof Error
              ? err.message
              : 'Errore di rete durante la sincronizzazione GitHub.',
        });
      } finally {
        setIsSyncingGithub(false);
      }
    },
    [isManager]
  );

  const refreshFullProjectStatus = useCallback(async () => {
    if (!isManager) return;
    setIsRefreshingBundle(true);
    try {
      const res = await fetchCombinedNovaSourceBundle(brain);
      setBundleFileCount(res.files.length);
      setBundleSyncedAt(res.syncedAt);
    } finally {
      setIsRefreshingBundle(false);
    }
  }, [brain, isManager]);

  useEffect(() => {
    if (!isManager) return;
    void refreshFullProjectStatus();
    void fetchGithubSyncStatus();
    const timer = window.setInterval(() => {
      void refreshFullProjectStatus();
    }, 15000);
    const onFocus = () => void refreshFullProjectStatus();
    window.addEventListener('focus', onFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [isManager, refreshFullProjectStatus, fetchGithubSyncStatus]);

  const handleExportFullZip = async () => {
    setExportingFullType('zip');
    setErrorMsg(null);
    setFullExportFeedback(null);
    try {
      const res = await exportNovaProjectZip(brain);
      setBundleFileCount(res.files.length);
      setBundleSyncedAt(res.syncedAt);
      setFullExportFeedback(
        `Pacchetto ZIP completo aggiornato (${res.files.length} file) esportato con successo.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Esportazione ZIP non riuscita.');
    } finally {
      setExportingFullType(null);
    }
  };

  const handleExportFullPdf = async () => {
    setExportingFullType('pdf');
    setErrorMsg(null);
    setFullExportFeedback(null);
    try {
      const res = await exportNovaProjectPdf(brain);
      setBundleFileCount(res.files.length);
      setBundleSyncedAt(res.syncedAt);
      setFullExportFeedback(
        `Documento PDF completo aggiornato (${res.files.length} file) esportato con successo.`
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Esportazione PDF non riuscita.');
    } finally {
      setExportingFullType(null);
    }
  };

  const srcDoc = useMemo(() => {
    if (brain.language === 'HTML') {
      return brain.code;
    }
    if (brain.language === 'CSS') {
      return `<!DOCTYPE html><html><head><style>${brain.code}</style></head><body style="font-family:system-ui;padding:24px;"><h2>Anteprima CSS</h2><p>Stili applicati in diretta.</p><button>Pulsante di esempio</button></body></html>`;
    }
    if (brain.language === 'JavaScript') {
      return `<!DOCTYPE html><html><body style="font-family:monospace;background:#0f172a;color:#e2e8f0;padding:20px;"><pre id="out"></pre><script>const log=(...a)=>{document.getElementById('out').textContent+=a.map(x=>typeof x==='object'?JSON.stringify(x,null,2):String(x)).join(' ')+'\\n';};console.log=log;try{${brain.code}}catch(e){log('Errore:',e.message);}</script></body></html>`;
    }
    return `<!DOCTYPE html><html><body style="font-family:monospace;background:#0f172a;color:#94a3b8;padding:24px;"><p>Anteprima visiva disponibile per HTML, CSS e JavaScript. File corrente: ${brain.filename}</p></body></html>`;
  }, [brain.code, brain.filename, brain.language]);

  const handleSaveManual = () => {
    if (!isManager) return;
    const savedName = brain.filename || 'progetto.txt';
    onPushSnapshot({
      code: brain.code,
      filename: savedName,
      language: brain.language,
      summary: 'Salvataggio manuale',
    });
    void onSavePrivateFile?.({
      name: savedName,
      mimeType: 'text/plain;charset=utf-8',
      data: brain.code,
      encoding: 'utf8',
      source: 'code_lab',
    });
    if (isManager && autoSyncGithub) {
      void syncProjectCommitToGithub({
        filename: savedName,
        code: brain.code,
        summary: 'Salvataggio file dal laboratorio codice',
      });
    }
    setSavedToast(true);
    setTimeout(() => setSavedToast(false), 2500);
  };

  const handleDownload = () => {
    const name = brain.filename || 'progetto.txt';
    void onSavePrivateFile?.({
      name,
      mimeType: 'text/plain;charset=utf-8',
      data: brain.code,
      encoding: 'utf8',
      source: 'code_lab',
    });
    const blob = new Blob([brain.code], { type: 'text/plain;charset=utf-8' });
    void saveBlobFile(blob, name);
  };

  const handleAskAi = async (customPrompt?: string) => {
    if (!isManager) return;
    const prompt = (customPrompt ?? aiPrompt).trim();
    if (!prompt || isGenerating) return;
    if (!customPrompt) setAiPrompt('');
    setErrorMsg(null);
    setAiMessage(null);
    setIsGenerating(true);

    try {
      const resp = await authorizedFetch(apiUrl('/api/code/assist'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt,
          currentCode: brain.code,
          filename: brain.filename,
          language: brain.language,
          identity: brain.identity,
          memories: brain.memories.slice(0, 10),
        }),
      });
      const data = await resp.json();
      if (!resp.ok || !data.code) {
        throw new Error(data.error || 'Impossibile generare il codice richiesto.');
      }

      const nextFilename = data.filename || brain.filename;
      const nextSummary = data.changesSummary || prompt.slice(0, 48);
      onPushSnapshot({
        code: data.code,
        filename: nextFilename,
        language: (LANGUAGES.includes(data.language) ? data.language : brain.language) as CodeLanguage,
        summary: nextSummary,
      });
      if (isManager && autoSyncGithub) {
        void syncProjectCommitToGithub({
          filename: nextFilename,
          code: data.code,
          summary: nextSummary,
        });
      }
      setAiMessage(data.explanation || 'Applicazione aggiornata.');
      setPreviewKey((k) => k + 1);
      setMobilePane('preview');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Errore durante la generazione AI.');
    } finally {
      setIsGenerating(false);
    }
  };

  const restoreSnapshot = (snap: CodeSnapshot) => {
    if (!isManager) return;
    onUpdateCodeState({
      code: snap.code,
      filename: snap.filename,
      language: snap.language,
    });
    setPreviewKey((k) => k + 1);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-semibold text-[#EDF1FA]">
            Laboratorio di programmazione
          </h2>
          <p className="mt-1 text-sm text-[#9BAAC4]">
            Descrivi un’app o una modifica in italiano e prova subito l’anteprima dal vivo. Funziona anche offline per modifiche locali.
          </p>
        </div>
      </div>

      {/* Manager-Only Always-Visible Live Complete Project Export (ZIP & PDF) */}
      {isManager && (
        <section
          aria-label="Esportazione progetto completo NOVA"
          className="rounded-2xl border border-[#4F6DF5]/35 bg-[#121826] p-4 sm:p-5 space-y-3"
        >
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex items-start gap-3 min-w-0">
              <span className="inline-flex h-10 w-10 items-center justify-center rounded-xl bg-[#4F6DF5]/15 text-[#8CA4FF] shrink-0">
                <FolderCode className="h-5 w-5" />
              </span>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-sm sm:text-base font-semibold text-[#EDF1FA]">
                    Progetto completo di NOVA (aggiornato automaticamente)
                  </h3>
                  {bundleFileCount !== null && (
                    <span className="rounded-md border border-emerald-500/35 bg-emerald-950/35 px-2 py-0.5 text-[11px] font-medium text-emerald-200 tabular-nums">
                      {bundleFileCount} file live
                    </span>
                  )}
                </div>
                <p className="mt-0.5 text-xs text-[#9BAAC4]">
                  Include Web, Server, Android, GitHub Actions, Firebase e memoria corrente e si aggiorna ad ogni modifica.
                  {bundleSyncedAt
                    ? ` Ultima sincronizzazione: ${new Date(bundleSyncedAt).toLocaleTimeString('it-IT')}.`
                    : ''}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void refreshFullProjectStatus()}
                disabled={isRefreshingBundle || exportingFullType !== null}
                title="Sincronizza subito i file modificati"
                className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-white/12 bg-[#161E31] px-3 py-2 text-xs font-medium text-[#CBD5E1] hover:bg-[#1E2942] hover:text-white disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${isRefreshingBundle ? 'animate-spin' : ''}`} />
                <span className="hidden sm:inline">Aggiorna</span>
              </button>

              <button
                type="button"
                onClick={() => void handleExportFullZip()}
                disabled={exportingFullType !== null}
                className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl bg-[#4F6DF5] px-4 py-2 text-xs sm:text-sm font-semibold text-white hover:bg-[#5F7BFF] disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
              >
                {exportingFullType === 'zip' ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <FileArchive className="h-4 w-4" />
                )}
                <span>Esporta ZIP completo</span>
              </button>

              <button
                type="button"
                onClick={() => void handleExportFullPdf()}
                disabled={exportingFullType !== null}
                className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl border border-[#4F6DF5]/55 bg-[#18233E] px-4 py-2 text-xs sm:text-sm font-semibold text-[#CBD8FF] hover:bg-[#1F2D4F] disabled:opacity-50 transition-colors cursor-pointer whitespace-nowrap"
              >
                {exportingFullType === 'pdf' ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <FileText className="h-4 w-4" />
                )}
                <span>Esporta PDF completo</span>
              </button>
            </div>
          </div>

          {fullExportFeedback && (
            <div className="rounded-xl border border-emerald-500/35 bg-emerald-950/25 px-3.5 py-2 text-xs text-emerald-100">
              {fullExportFeedback}
            </div>
          )}

          {/* Automatic GitHub Commit Sync Bar (.env.example repo) */}
          <div className="rounded-xl border border-white/8 bg-[#0E1420] px-3.5 py-3 space-y-2">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <label className="inline-flex items-center gap-2.5 text-xs text-[#EDF1FA] cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoSyncGithub}
                  onChange={(e) => toggleAutoSyncGithub(e.target.checked)}
                  className="h-4 w-4 accent-[#4F6DF5]"
                />
                <span>
                  Commit automatico su GitHub al salvataggio
                  {githubSyncRepo ? (
                    <span className="ml-1.5 font-mono text-[11px] text-[#8CA4FF]">
                      ({githubSyncRepo})
                    </span>
                  ) : null}
                </span>
              </label>

              <div className="flex items-center gap-2 shrink-0">
                <span
                  className={`rounded-md border px-2 py-0.5 text-[11px] font-medium ${
                    githubHasSyncToken
                      ? 'border-emerald-500/35 bg-emerald-950/35 text-emerald-200'
                      : 'border-amber-500/35 bg-amber-950/35 text-amber-200'
                  }`}
                >
                  {githubHasSyncToken ? 'Token GitHub attivo' : 'Token Secrets mancante'}
                </span>

                <button
                  type="button"
                  disabled={isSyncingGithub}
                  onClick={() =>
                    void syncProjectCommitToGithub({
                      filename: brain.filename || 'progetto.txt',
                      code: brain.code,
                      summary: 'Sincronizzazione manuale progetto NOVA',
                    })
                  }
                  className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-white/12 bg-[#161E31] px-3 py-1 text-xs font-medium text-[#CBD5E1] hover:bg-[#1E2942] hover:text-white disabled:opacity-50 cursor-pointer"
                >
                  {isSyncingGithub ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-[#8CA4FF]" />
                  ) : (
                    <GitCommitHorizontal className="h-3.5 w-3.5 text-[#8CA4FF]" />
                  )}
                  <span>{isSyncingGithub ? 'Commit in corso...' : 'Commit ora'}</span>
                </button>
              </div>
            </div>

            {githubSyncStatus && (
              <div
                className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-[11px] ${
                  githubSyncStatus.kind === 'ok'
                    ? 'border-emerald-500/30 bg-emerald-950/20 text-emerald-100'
                    : githubSyncStatus.kind === 'warn'
                      ? 'border-amber-500/30 bg-amber-950/20 text-amber-100'
                      : 'border-rose-500/35 bg-rose-950/25 text-rose-100'
                }`}
              >
                <span>{githubSyncStatus.text}</span>
                {githubSyncStatus.commitUrl && (
                  <a
                    href={githubSyncStatus.commitUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-mono font-semibold text-emerald-300 hover:underline shrink-0"
                  >
                    <span>{githubSyncStatus.commitSha?.slice(0, 7) || 'Vedi commit'}</span>
                    <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </div>
            )}
          </div>
        </section>
      )}

      {/* Natural Language AI Builder Bar (Manager-only) or Read-Only Notice (User) */}
      {isManager ? (
        <section className="rounded-2xl border border-white/10 bg-[#121826] p-4 sm:p-5 space-y-3">
          <div className="flex flex-col sm:flex-row gap-2.5">
            <input
              type="text"
              value={aiPrompt}
              onChange={(e) => setAiPrompt(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleAskAi();
              }}
              placeholder="Es: Crea un timer Pomodoro elegante con notifiche visive e suoni..."
              className="min-h-[44px] flex-1 rounded-xl border border-white/12 bg-[#0E1420] px-4 py-2.5 text-sm text-[#EDF1FA] placeholder:text-[#64748B] focus:border-[#4F6DF5] focus:outline-none"
            />
            <button
              type="button"
              onClick={() => handleAskAi()}
              disabled={isGenerating || !aiPrompt.trim()}
              className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#4F6DF5] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#5F7BFF] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isGenerating ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Wand2 className="h-4 w-4" />
              )}
              <span>{isGenerating ? 'Generazione...' : 'Crea o Modifica con AI'}</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs text-[#9BAAC4]">Idee rapide:</span>
            {[
              'Crea una calcolatrice scientifica scura',
              'Crea un convertitore di valute e unità',
              'Migliora grafica, animazioni e responsività mobile',
            ].map((idea) => (
              <button
                key={idea}
                type="button"
                onClick={() => handleAskAi(idea)}
                disabled={isGenerating}
                className="rounded-lg border border-white/8 bg-[#161E31] px-2.5 py-1 text-xs text-[#CBD5E1] hover:border-[#4F6DF5]/50 hover:text-white transition-colors cursor-pointer"
              >
                {idea}
              </button>
            ))}
          </div>

          {aiMessage && (
            <div className="rounded-xl border border-[#4F6DF5]/35 bg-[#18233E] px-4 py-2.5 text-xs text-[#CBD8FF]">
              {aiMessage}
            </div>
          )}
          {errorMsg && (
            <div className="rounded-xl border border-red-500/35 bg-red-950/40 px-4 py-2.5 text-xs text-red-200">
              {errorMsg}
            </div>
          )}
        </section>
      ) : (
        <section className="flex items-start gap-2.5 rounded-2xl border border-amber-500/30 bg-amber-950/20 px-4 py-3 text-xs text-amber-100">
          <Lock className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
          <span>
            Modalità Utente (Sola lettura codice): puoi provare l’anteprima dal vivo ed esportare il file, mentre le modifiche al codice sorgente e il generatore AI sono riservati all’account Manager.
          </span>
        </section>
      )}

      {/* Mobile Pane Toggle */}
      <div className="flex lg:hidden rounded-xl border border-white/10 bg-[#121826] p-1">
        <button
          type="button"
          onClick={() => setMobilePane('editor')}
          className={`flex-1 inline-flex items-center justify-center gap-2 rounded-lg py-2 text-xs font-medium cursor-pointer ${
            mobilePane === 'editor' ? 'bg-[#4F6DF5] text-white' : 'text-[#9BAAC4]'
          }`}
        >
          <Code2 className="h-4 w-4" />
          <span>Codice sorgente</span>
        </button>
        <button
          type="button"
          onClick={() => setMobilePane('preview')}
          className={`flex-1 inline-flex items-center justify-center gap-2 rounded-lg py-2 text-xs font-medium cursor-pointer ${
            mobilePane === 'preview' ? 'bg-[#4F6DF5] text-white' : 'text-[#9BAAC4]'
          }`}
        >
          <Eye className="h-4 w-4" />
          <span>Anteprima live</span>
        </button>
      </div>

      {/* Split Editor + Live Preview */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Editor */}
        <section
          className={`rounded-2xl border border-white/10 bg-[#121826] flex flex-col overflow-hidden ${
            mobilePane === 'preview' ? 'hidden lg:flex' : 'flex'
          }`}
        >
          <div className="flex flex-wrap items-center gap-2 border-b border-white/8 bg-[#0F1522] p-3">
            <input
              type="text"
              aria-label="Nome file"
              readOnly={!isManager}
              disabled={!isManager}
              value={brain.filename}
              onChange={(e) => {
                if (isManager) onUpdateCodeState({ filename: e.target.value });
              }}
              className="min-w-[140px] flex-1 rounded-lg border border-white/10 bg-[#161E31] px-3 py-1.5 text-xs font-mono text-[#EDF1FA] focus:border-[#4F6DF5] focus:outline-none disabled:opacity-70"
            />
            <select
              aria-label="Linguaggio"
              disabled={!isManager}
              value={brain.language}
              onChange={(e) => {
                if (isManager) onUpdateCodeState({ language: e.target.value as CodeLanguage });
              }}
              className="rounded-lg border border-white/10 bg-[#161E31] px-2.5 py-1.5 text-xs text-[#EDF1FA] focus:border-[#4F6DF5] focus:outline-none disabled:opacity-70"
            >
              {LANGUAGES.map((l) => (
                <option key={l} value={l}>
                  {l}
                </option>
              ))}
            </select>
            {isManager && (
              <button
                type="button"
                onClick={handleSaveManual}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#161E31] px-3 py-1.5 text-xs font-medium text-[#EDF1FA] hover:bg-[#1E2942] cursor-pointer"
              >
                {savedToast ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : null}
                <span>{savedToast ? 'Salvato' : 'Salva'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleDownload}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#4F6DF5] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#5F7BFF] cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Esporta</span>
            </button>
          </div>

          <textarea
            value={brain.code}
            readOnly={!isManager}
            onChange={(e) => {
              if (isManager) onUpdateCodeState({ code: e.target.value });
            }}
            spellCheck={false}
            aria-label="Editor di codice"
            className="h-[460px] w-full resize-none bg-[#0B0F19] p-4 font-mono text-xs sm:text-sm leading-relaxed text-[#E2E8F0] focus:outline-none"
          />

          {/* Snapshot History */}
          {isManager && brain.codeHistory && brain.codeHistory.length > 0 && (
            <div className="border-t border-white/8 bg-[#0F1522] p-3">
              <div className="flex items-center gap-2 text-xs text-[#9BAAC4] mb-2">
                <History className="h-3.5 w-3.5" />
                <span>Cronologia versioni recenti</span>
              </div>
              <div className="flex gap-2 overflow-x-auto pb-1">
                {brain.codeHistory.slice(0, 6).map((snap) => (
                  <button
                    key={snap.id}
                    type="button"
                    onClick={() => restoreSnapshot(snap)}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#161E31] px-2.5 py-1 text-xs text-[#CBD5E1] hover:border-[#4F6DF5]/50 hover:text-white whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <RotateCcw className="h-3 w-3" />
                    <span className="max-w-[160px] truncate">{snap.summary}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>

        {/* Live Preview */}
        <section
          className={`rounded-2xl border border-white/10 bg-[#121826] flex flex-col overflow-hidden ${
            mobilePane === 'editor' ? 'hidden lg:flex' : 'flex'
          }`}
        >
          <div className="flex items-center justify-between border-b border-white/8 bg-[#0F1522] px-4 py-2.5">
            <span className="text-xs font-medium text-[#CBD5E1]">
              Anteprima interattiva ({brain.language})
            </span>
            <button
              type="button"
              onClick={() => setPreviewKey((k) => k + 1)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#161E31] px-2.5 py-1 text-xs text-[#CBD5E1] hover:bg-[#1E2942] cursor-pointer"
            >
              <Play className="h-3 w-3" />
              <span>Riesegui</span>
            </button>
          </div>
          <iframe
            key={previewKey}
            title="Anteprima applicazione NOVA"
            sandbox="allow-scripts"
            srcDoc={srcDoc}
            className="h-[510px] w-full bg-white"
          />
        </section>
      </div>
    </div>
  );
};
