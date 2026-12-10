import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Globe,
  KeyRound,
  Loader2,
  LogIn,
  Mail,
  ShieldCheck,
  User,
  UserPlus,
} from 'lucide-react';
import type { NovaSignupPolicy } from '../types/nova';
import { getActiveAuthHostname } from '../firebase';
import { isNativeAndroid } from '../utils/platform';

export type LoginTab = 'signin' | 'register' | 'reset';
export type AccountMode = 'none' | 'other_account' | 'manager';

interface NovaLoginScreenProps {
  keepConnected: boolean;
  onChangeKeepConnected: (value: boolean) => void;
  signupPolicy?: NovaSignupPolicy;
  isLoading?: boolean;
  anonymousLoading?: boolean;
  errorMessage?: string | null;
  infoMessage?: string | null;
  onEnterAnonymousGuest: () => Promise<boolean>;
  onSignInWithGoogle: (keepConnectedOverride?: boolean) => Promise<void>;
  onSignInWithEmail?: (
    email: string,
    password: string,
    keepConnectedOverride?: boolean
  ) => Promise<void>;
  onRegisterWithEmail?: (
    email: string,
    password: string,
    keepConnectedOverride?: boolean,
    displayName?: string
  ) => Promise<void>;
  onSendPasswordReset?: (email: string) => Promise<void>;
}

export const NovaLoginScreen: React.FC<NovaLoginScreenProps> = ({
  keepConnected,
  onChangeKeepConnected,
  signupPolicy = { allowPublicSignup: true, maintenanceNotice: null },
  isLoading = false,
  anonymousLoading = false,
  errorMessage = null,
  infoMessage = null,
  onEnterAnonymousGuest,
  onSignInWithGoogle,
  onSignInWithEmail,
  onRegisterWithEmail,
  onSendPasswordReset,
}) => {
  const nativeAndroid = isNativeAndroid();
  const activeHostname = getActiveAuthHostname();

  const inviteContext = useMemo(() => {
    if (typeof window === 'undefined') return { inviteEmail: '', hasInvite: false };
    const params = new URLSearchParams(window.location.search);
    const inviteEmail = (params.get('inviteEmail') || '').trim();
    const hasInvite = Boolean(inviteEmail || params.get('inviteId'));
    return { inviteEmail, hasInvite };
  }, []);

  const canRegister = signupPolicy.allowPublicSignup || inviteContext.hasInvite;

  const [accountMode, setAccountMode] = useState<AccountMode>(() =>
    inviteContext.hasInvite ? 'other_account' : 'none'
  );
  const [tab, setTab] = useState<LoginTab>(
    inviteContext.hasInvite && canRegister ? 'register' : 'signin'
  );
  const [isSubmittingAccount, setIsSubmittingAccount] = useState(false);
  const [anonymousErrorLocal, setAnonymousErrorLocal] = useState<string | null>(null);
  const [displayNameInput, setDisplayNameInput] = useState('');
  const [emailInput, setEmailInput] = useState(inviteContext.inviteEmail);
  const [passwordInput, setPasswordInput] = useState('');
  const [confirmPasswordInput, setConfirmPasswordInput] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);

  const handleAnonymousEntry = async () => {
    setLocalError(null);
    setAnonymousErrorLocal(null);
    const ok = await onEnterAnonymousGuest();
    if (!ok && !errorMessage) {
      setAnonymousErrorLocal(
        'Accesso anonimo non riuscito. Verifica la connessione o lo stato di Anonymous Auth su Firebase.'
      );
    }
  };

  const handleGoogleLogin = async () => {
    setLocalError(null);
    setAnonymousErrorLocal(null);
    setIsSubmittingAccount(true);
    try {
      await onSignInWithGoogle(keepConnected);
    } finally {
      setIsSubmittingAccount(false);
    }
  };

  const handleEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocalError(null);
    setAnonymousErrorLocal(null);
    const cleanedEmail = emailInput.trim();
    if (!cleanedEmail) {
      setLocalError('Inserisci un indirizzo email valido.');
      return;
    }

    if (tab === 'reset') {
      if (!onSendPasswordReset) return;
      setIsSubmittingAccount(true);
      try {
        await onSendPasswordReset(cleanedEmail);
      } finally {
        setIsSubmittingAccount(false);
      }
      return;
    }

    if (!passwordInput) {
      setLocalError('Inserisci la password.');
      return;
    }

    if (tab === 'register') {
      if (!canRegister) {
        setLocalError('La registrazione pubblica è momentaneamente chiusa dal Manager.');
        return;
      }
      if (passwordInput.length < 6) {
        setLocalError('La password deve avere almeno 6 caratteri.');
        return;
      }
      if (passwordInput !== confirmPasswordInput) {
        setLocalError('Le due password non coincidono.');
        return;
      }
      if (!onRegisterWithEmail) return;
      setIsSubmittingAccount(true);
      try {
        await onRegisterWithEmail(
          cleanedEmail,
          passwordInput,
          keepConnected,
          displayNameInput.trim() || undefined
        );
      } finally {
        setIsSubmittingAccount(false);
      }
      return;
    }

    if (!onSignInWithEmail) return;
    setIsSubmittingAccount(true);
    try {
      await onSignInWithEmail(cleanedEmail, passwordInput, keepConnected);
    } finally {
      setIsSubmittingAccount(false);
    }
  };

  const busy = isLoading || anonymousLoading || isSubmittingAccount;
  const displayedError = localError || anonymousErrorLocal || errorMessage;

  return (
    <div className="min-h-screen bg-[#070B0E] text-[#EDF1FA] flex flex-col justify-center px-4 py-8 sm:px-6">
      <div className="mx-auto w-full max-w-md rounded-3xl border border-white/10 bg-[#0D1318] p-5 sm:p-6 space-y-5 shadow-2xl">
        {/* Brand Header (matches attached mockup) */}
        <div className="text-center space-y-1.5 pt-1">
          <h1 className="font-display text-3xl font-bold tracking-wider text-emerald-400">
            NOVA
          </h1>
          <p className="text-sm text-[#AAB8CE]">
            Il tuo assistente personale
          </p>
        </div>

        {/* Maintenance / Admin Notice */}
        {signupPolicy.maintenanceNotice && (
          <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/35 bg-amber-950/25 px-3.5 py-2.5 text-xs text-amber-100">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
            <span>{signupPolicy.maintenanceNotice}</span>
          </div>
        )}

        {/* Invitation Banner */}
        {inviteContext.hasInvite && (
          <div className="flex items-start gap-2.5 rounded-xl border border-[#4F6DF5]/40 bg-[#4F6DF5]/10 px-3.5 py-2.5 text-xs text-[#CBD8FF]">
            <Mail className="mt-0.5 h-4 w-4 shrink-0 text-[#8CA4FF]" />
            <span>
              Hai aperto un link di invito NOVA{inviteContext.inviteEmail ? ` per ${inviteContext.inviteEmail}` : ''}. Completa la registrazione o accedi nella sezione sottostante.
            </span>
          </div>
        )}

        {infoMessage && (
          <div className="flex items-start gap-2 rounded-xl border border-emerald-500/35 bg-emerald-950/30 px-3.5 py-2.5 text-xs text-emerald-100">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400" />
            <span>{infoMessage}</span>
          </div>
        )}

        {displayedError && (
          <div className="flex items-start gap-2 rounded-xl border border-rose-500/35 bg-rose-950/30 px-3.5 py-2.5 text-xs text-rose-100 leading-relaxed">
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-rose-400" />
            <span>{displayedError}</span>
          </div>
        )}

        {/* SEZIONE A – Accesso rapido (Firebase Anonymous Authentication, zero credenziali) */}
        <section
          aria-label="Accesso rapido"
          className="rounded-2xl border border-white/10 bg-[#141A1E] p-5 space-y-4"
        >
          <div className="space-y-1">
            <h2 className="text-lg font-bold text-white">
              Accesso rapido
            </h2>
            <p className="text-sm text-[#B8C4D4]">
              Entra e utilizza NOVA senza registrazione.
            </p>
          </div>

          <button
            type="button"
            disabled={busy}
            onClick={() => void handleAnonymousEntry()}
            className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-xl bg-emerald-500 px-4 py-3 text-base font-semibold text-white hover:bg-emerald-400 transition-colors cursor-pointer disabled:opacity-60"
          >
            {anonymousLoading ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Accesso anonimo in corso...</span>
              </>
            ) : (
              <>
                <User className="h-4 w-4" />
                <span>Entra come Utente Prova</span>
              </>
            )}
          </button>

          <p className="text-center text-xs leading-relaxed text-[#9BAAC4]">
            Nessuna email, nessuna password, nessuna registrazione.
          </p>
        </section>

        {/* SEZIONE B – Accedi con il tuo account */}
        <section
          aria-label="Accedi con il tuo account"
          className="rounded-2xl border border-white/10 bg-[#141A1E] p-5 space-y-4"
        >
          <div className="space-y-1">
            <h2 className="text-lg font-bold text-white">
              Accedi con il tuo account
            </h2>
            <p className="text-sm text-[#B8C4D4]">
              Per utilizzare un account personale o Manager.
            </p>
          </div>

          <div className="space-y-2.5">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleGoogleLogin()}
              className="w-full min-h-[46px] inline-flex items-center justify-center gap-2.5 rounded-xl border border-white/14 bg-[#1D2429] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#252E35] transition-colors cursor-pointer disabled:opacity-60"
            >
              {isSubmittingAccount && accountMode === 'none' ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Globe className="h-4 w-4" />
              )}
              <span>Accedi con Google</span>
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setLocalError(null);
                setAnonymousErrorLocal(null);
                setAccountMode((prev) => (prev === 'other_account' ? 'none' : 'other_account'));
              }}
              className={`w-full min-h-[46px] inline-flex items-center justify-center gap-2.5 rounded-xl border px-4 py-2.5 text-sm font-semibold transition-colors cursor-pointer disabled:opacity-60 ${
                accountMode === 'other_account'
                  ? 'border-[#4F6DF5] bg-[#4F6DF5]/20 text-white'
                  : 'border-white/14 bg-[#1D2429] text-white hover:bg-[#252E35]'
              }`}
            >
              <User className="h-4 w-4" />
              <span>Accedi con un altro account</span>
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setLocalError(null);
                setAnonymousErrorLocal(null);
                setTab('signin');
                setAccountMode((prev) => (prev === 'manager' ? 'none' : 'manager'));
              }}
              className={`w-full min-h-[46px] inline-flex items-center justify-center gap-2.5 rounded-xl border px-4 py-2.5 text-sm font-semibold transition-colors cursor-pointer disabled:opacity-60 ${
                accountMode === 'manager'
                  ? 'border-[#4F6DF5] bg-[#4F6DF5] text-white'
                  : 'border-white/14 bg-[#1D2429] text-white hover:bg-[#252E35]'
              }`}
            >
              <ShieldCheck className="h-4 w-4" />
              <span>Accesso Manager</span>
            </button>
          </div>

          {/* Expanded Credentials Form for Option 2 (Other Account) or Option 3 (Manager Access) */}
          {accountMode !== 'none' && (
            <div className="mt-3 rounded-xl border border-white/10 bg-[#0E1420] p-4 space-y-4">
              {accountMode === 'manager' ? (
                <div className="rounded-xl border border-[#4F6DF5]/35 bg-[#4F6DF5]/10 px-3.5 py-2.5 text-xs text-[#CBD8FF] space-y-1">
                  <div className="flex items-center gap-2 font-semibold text-white">
                    <ShieldCheck className="h-4 w-4 text-[#8CA4FF]" />
                    <span>Area Riservata Manager</span>
                  </div>
                  <p className="text-[11px] leading-relaxed text-[#AAB8CE]">
                    Il ruolo Manager viene verificato dal server e dalle regole Firestore: gli account Utente Prova o standard non possono ottenere privilegi amministrativi.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-3 gap-1 rounded-xl border border-white/10 bg-[#121826] p-1">
                  <button
                    type="button"
                    onClick={() => {
                      setTab('signin');
                      setLocalError(null);
                    }}
                    className={`min-h-[36px] inline-flex items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-semibold transition-colors cursor-pointer ${
                      tab === 'signin'
                        ? 'bg-[#4F6DF5] text-white'
                        : 'text-[#9BAAC4] hover:text-white'
                    }`}
                  >
                    <LogIn className="h-3.5 w-3.5" />
                    <span>Accedi</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setTab('register');
                      setLocalError(null);
                    }}
                    className={`min-h-[36px] inline-flex items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-semibold transition-colors cursor-pointer ${
                      tab === 'register'
                        ? 'bg-[#4F6DF5] text-white'
                        : 'text-[#9BAAC4] hover:text-white'
                    }`}
                  >
                    <UserPlus className="h-3.5 w-3.5" />
                    <span>Registrati</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setTab('reset');
                      setLocalError(null);
                    }}
                    className={`min-h-[36px] inline-flex items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-semibold transition-colors cursor-pointer ${
                      tab === 'reset'
                        ? 'bg-[#4F6DF5] text-white'
                        : 'text-[#9BAAC4] hover:text-white'
                    }`}
                  >
                    <KeyRound className="h-3.5 w-3.5" />
                    <span>Recupera</span>
                  </button>
                </div>
              )}

              {accountMode === 'other_account' && tab === 'register' && !canRegister ? (
                <div className="rounded-xl border border-amber-500/30 bg-amber-950/20 p-3.5 text-xs text-amber-100 leading-relaxed">
                  Le nuove registrazioni pubbliche sono state disattivate dal Manager. Usa un link di invito oppure entra subito tramite “ENTRA COME UTENTE PROVA”.
                </div>
              ) : (
                <form onSubmit={(e) => void handleEmailSubmit(e)} className="space-y-3">
                  {accountMode === 'other_account' && tab === 'register' && (
                    <div>
                      <label htmlFor="nova-login-name" className="block text-[11px] font-medium text-[#9BAAC4] mb-1">
                        Nome visualizzato
                      </label>
                      <input
                        id="nova-login-name"
                        type="text"
                        value={displayNameInput}
                        onChange={(e) => setDisplayNameInput(e.target.value)}
                        placeholder="Es. Mario Rossi"
                        autoComplete="name"
                        className="min-h-[42px] w-full rounded-xl border border-white/12 bg-[#121826] px-3.5 py-2 text-xs text-[#EDF1FA] placeholder:text-[#64748B] focus:border-[#4F6DF5] focus:outline-none"
                      />
                    </div>
                  )}

                  <div>
                    <label htmlFor="nova-login-email" className="block text-[11px] font-medium text-[#9BAAC4] mb-1">
                      {accountMode === 'manager' ? 'Email Manager' : 'Email account'}
                    </label>
                    <input
                      id="nova-login-email"
                      type="email"
                      required
                      value={emailInput}
                      onChange={(e) => setEmailInput(e.target.value)}
                      placeholder="nome@esempio.com"
                      autoComplete="email"
                      className="min-h-[42px] w-full rounded-xl border border-white/12 bg-[#121826] px-3.5 py-2 text-xs text-[#EDF1FA] placeholder:text-[#64748B] focus:border-[#4F6DF5] focus:outline-none"
                    />
                  </div>

                  {(accountMode === 'manager' || tab !== 'reset') && (
                    <div>
                      <label htmlFor="nova-login-password" className="block text-[11px] font-medium text-[#9BAAC4] mb-1">
                        Password
                      </label>
                      <input
                        id="nova-login-password"
                        type="password"
                        required
                        value={passwordInput}
                        onChange={(e) => setPasswordInput(e.target.value)}
                        placeholder={
                          accountMode === 'other_account' && tab === 'register'
                            ? 'Minimo 6 caratteri'
                            : 'Inserisci la password'
                        }
                        autoComplete={
                          accountMode === 'other_account' && tab === 'register'
                            ? 'new-password'
                            : 'current-password'
                        }
                        className="min-h-[42px] w-full rounded-xl border border-white/12 bg-[#121826] px-3.5 py-2 text-xs text-[#EDF1FA] placeholder:text-[#64748B] focus:border-[#4F6DF5] focus:outline-none"
                      />
                    </div>
                  )}

                  {accountMode === 'other_account' && tab === 'register' && (
                    <div>
                      <label htmlFor="nova-login-confirm" className="block text-[11px] font-medium text-[#9BAAC4] mb-1">
                        Conferma password
                      </label>
                      <input
                        id="nova-login-confirm"
                        type="password"
                        required
                        value={confirmPasswordInput}
                        onChange={(e) => setConfirmPasswordInput(e.target.value)}
                        placeholder="Ripeti la password"
                        autoComplete="new-password"
                        className="min-h-[42px] w-full rounded-xl border border-white/12 bg-[#121826] px-3.5 py-2 text-xs text-[#EDF1FA] placeholder:text-[#64748B] focus:border-[#4F6DF5] focus:outline-none"
                      />
                    </div>
                  )}

                  {(accountMode === 'manager' || tab !== 'reset') && (
                    <div className="flex items-center justify-between gap-3 rounded-xl border border-white/10 bg-[#121826] px-3.5 py-2.5">
                      <div>
                        <p className="text-xs font-semibold text-[#EDF1FA]">Resta collegato</p>
                        <p className="text-[11px] text-[#9BAAC4]">
                          {keepConnected
                            ? 'Sessione persistente al riavvio'
                            : 'Sessione temporanea alla chiusura'}
                        </p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={keepConnected}
                        aria-label="Resta collegato"
                        onClick={() => onChangeKeepConnected(!keepConnected)}
                        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors cursor-pointer ${
                          keepConnected
                            ? 'border-[#4F6DF5] bg-[#4F6DF5]'
                            : 'border-white/20 bg-[#182135]'
                        }`}
                      >
                        <span
                          className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                            keepConnected ? 'translate-x-6' : 'translate-x-1'
                          }`}
                        />
                      </button>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={busy}
                    className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 rounded-xl bg-[#4F6DF5] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#5F7BFF] transition-colors cursor-pointer disabled:opacity-60"
                  >
                    {isSubmittingAccount ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        <span>Verifica in corso...</span>
                      </>
                    ) : accountMode === 'other_account' && tab === 'register' ? (
                      <>
                        <UserPlus className="h-4 w-4" />
                        <span>Crea Account Utente</span>
                      </>
                    ) : accountMode === 'other_account' && tab === 'reset' ? (
                      <>
                        <Mail className="h-4 w-4" />
                        <span>Invia link recupero password</span>
                      </>
                    ) : (
                      <>
                        <LogIn className="h-4 w-4" />
                        <span>
                          {accountMode === 'manager'
                            ? 'Accedi come Manager'
                            : 'Accedi con Email e Password'}
                        </span>
                      </>
                    )}
                  </button>

                  {accountMode === 'manager' && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleGoogleLogin()}
                      className="w-full min-h-[42px] inline-flex items-center justify-center gap-2 rounded-xl border border-white/14 bg-[#161E31] px-4 py-2 text-xs font-semibold text-[#EDF1FA] hover:bg-[#1E2942] transition-colors cursor-pointer disabled:opacity-60"
                    >
                      <KeyRound className="h-4 w-4 text-[#8CA4FF]" />
                      <span>Accedi come Manager con Google</span>
                    </button>
                  )}
                </form>
              )}
            </div>
          )}

          {nativeAndroid && (
            <p className="text-[11px] leading-relaxed text-[#7D8DA8] text-center">
              Dominio attivo APK: <span className="font-mono text-[#9BAAC4]">{activeHostname}</span> · “Utente Prova” ed Email/Password funzionano direttamente nell’app Android.
            </p>
          )}
        </section>
      </div>
    </div>
  );
};
