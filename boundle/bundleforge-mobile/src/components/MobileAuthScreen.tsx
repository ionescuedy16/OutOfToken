import { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  Shield,
  Ticket,
  UserPlus,
  Users,
} from 'lucide-react';
import type { MobileAccount } from '../types';
import {
  loginMobileAccount,
  signupMobileWithInvite,
  verifyMobileInviteCode,
  type MobileInviteVerifyResult,
} from '../auth';

interface MobileAuthScreenProps {
  initialInviteCode?: string;
  onAuthenticated: (account: MobileAccount) => void;
}

const DEMO_ACCOUNTS = [
  {
    label: 'Admin General',
    detail: 'Toate dep. & invitații',
    email: 'admin@boundle.io',
    password: 'admin123',
    icon: Shield,
  },
  {
    label: 'Admin Departament · Marketing',
    detail: 'Marketing + Other',
    email: 'marketing@boundle.io',
    password: 'dept123',
    icon: Shield,
  },
  {
    label: 'Admin Departament · Product',
    detail: 'Product & Tech + Other',
    email: 'product@boundle.io',
    password: 'dept123',
    icon: Shield,
  },
  {
    label: 'Membru',
    detail: 'Idei & votare',
    email: 'maria@boundle.io',
    password: 'member123',
    icon: Users,
  },
] as const;

export function MobileAuthScreen({
  initialInviteCode = '',
  onAuthenticated,
}: MobileAuthScreenProps) {
  const [mode, setMode] = useState<'login' | 'invite'>(
    initialInviteCode ? 'invite' : 'login'
  );
  const [rememberMe, setRememberMe] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('boundle_go_remember_me');
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });
  const [loginEmail, setLoginEmail] = useState<string>(() => {
    try {
      return localStorage.getItem('boundle_go_remembered_email') ?? '';
    } catch {
      return '';
    }
  });
  const [loginPassword, setLoginPassword] = useState('');

  const [inviteCode, setInviteCode] = useState(initialInviteCode);
  const [inviteCheck, setInviteCheck] = useState<MobileInviteVerifyResult | null>(null);
  const [checkingInvite, setCheckingInvite] = useState(false);
  const [signupName, setSignupName] = useState('');
  const [signupEmail, setSignupEmail] = useState('');
  const [signupPassword, setSignupPassword] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (mode !== 'invite') return;
    const trimmed = inviteCode.trim();
    if (!trimmed) {
      setInviteCheck(null);
      return;
    }
    let cancelled = false;
    setCheckingInvite(true);
    const timer = window.setTimeout(() => {
      verifyMobileInviteCode(trimmed)
        .then((res) => {
          if (cancelled) return;
          setInviteCheck(res);
          if (res.valid && res.invitation?.email) {
            setSignupEmail(res.invitation.email);
          }
        })
        .catch(() => {
          if (!cancelled) setInviteCheck(null);
        })
        .finally(() => {
          if (!cancelled) setCheckingInvite(false);
        });
    }, 250);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [inviteCode, mode]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const account = await loginMobileAccount(loginEmail, loginPassword, rememberMe);
      try {
        localStorage.setItem('boundle_go_remember_me', String(rememberMe));
        if (rememberMe) {
          localStorage.setItem('boundle_go_remembered_email', loginEmail.trim());
        } else {
          localStorage.removeItem('boundle_go_remembered_email');
        }
      } catch {
        // Ignore
      }
      onAuthenticated(account);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Autentificarea a eșuat.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleQuickLogin = async (email: string, password: string) => {
    setError('');
    setSubmitting(true);
    try {
      const account = await loginMobileAccount(email, password, rememberMe);
      onAuthenticated(account);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Autentificarea a eșuat.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const account = await signupMobileWithInvite({
        inviteCode,
        name: signupName,
        email: signupEmail,
        password: signupPassword,
      });
      onAuthenticated(account);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Înregistrarea a eșuat.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#F6F5EF] px-4 py-8 text-[#141414]">
      <div className="mx-auto max-w-[430px] space-y-5">
        <div className="flex flex-col items-center text-center">
          <img
            src="/boundle-go-logo.png"
            alt="Boundle GO"
            className="h-7 w-auto object-contain"
          />
          <p className="mt-2 text-xs text-[#62625E]">
            Conturi sincronizate live cu Boundle Desktop
          </p>
        </div>

        <div className="rounded-3xl border border-[#EAEAE4] bg-white p-5 shadow-xs">
          {/* Mode Switcher */}
          <div className="grid grid-cols-2 gap-1 rounded-2xl border border-[#E7E6E0] bg-[#F6F5EF] p-1">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError('');
              }}
              className={`rounded-xl py-2 text-xs font-semibold transition ${
                mode === 'login'
                  ? 'bg-white text-[#141414] shadow-2xs'
                  : 'text-[#62625E]'
              }`}
            >
              Sign in
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('invite');
                setError('');
              }}
              className={`inline-flex items-center justify-center gap-1 rounded-xl py-2 text-xs font-semibold transition ${
                mode === 'invite'
                  ? 'bg-white text-[#141414] shadow-2xs'
                  : 'text-[#62625E]'
              }`}
            >
              <Ticket className="h-3.5 w-3.5" />
              Cod Invitație
            </button>
          </div>

          {error && (
            <div className="mt-3.5 flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {mode === 'login' ? (
            <form onSubmit={handleLogin} className="mt-4 space-y-3">
              <label className="block text-xs font-medium text-[#4A4A46]">
                Email
                <div className="relative mt-1">
                  <Mail className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[#8A8983]" />
                  <input
                    type="email"
                    required
                    value={loginEmail}
                    onChange={(e) => setLoginEmail(e.target.value)}
                    placeholder="admin@boundle.io"
                    className="w-full rounded-xl border border-[#DFDED7] bg-[#FAFAF7] py-2 pl-9 pr-3 text-sm text-[#141414] placeholder-[#8A8983] focus:border-[#141414] focus:bg-white focus:outline-none"
                  />
                </div>
              </label>

              <label className="block text-xs font-medium text-[#4A4A46]">
                Parolă
                <div className="relative mt-1">
                  <Lock className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-[#8A8983]" />
                  <input
                    type="password"
                    required
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full rounded-xl border border-[#DFDED7] bg-[#FAFAF7] py-2 pl-9 pr-3 text-sm text-[#141414] placeholder-[#8A8983] focus:border-[#141414] focus:bg-white focus:outline-none"
                  />
                </div>
              </label>

              <label className="flex cursor-pointer items-center gap-2 text-xs text-[#52524E] select-none">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                  className="h-4 w-4 rounded border-[#DFDED7] accent-[#141414]"
                />
                <span>Remember me (30 zile)</span>
              </label>

              <button
                type="submit"
                disabled={submitting}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#141414] py-2.5 text-sm font-semibold text-white transition hover:bg-[#2A2A2A] disabled:opacity-60"
              >
                {submitting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <KeyRound className="h-4 w-4" />
                )}
                <span>Autentificare</span>
              </button>
            </form>
          ) : (
            <form onSubmit={handleSignup} className="mt-4 space-y-3">
              <label className="block text-xs font-medium text-[#4A4A46]">
                Cod de invitație (de la Admin)
                <input
                  type="text"
                  required
                  value={inviteCode}
                  onChange={(e) => setInviteCode(e.target.value.toUpperCase())}
                  placeholder="INV-XXXX-XXXX"
                  className="mt-1 w-full rounded-xl border border-[#DFDED7] bg-[#FAFAF7] px-3 py-2 font-mono text-sm uppercase text-[#141414] placeholder-[#8A8983] focus:border-[#141414] focus:bg-white focus:outline-none"
                />
              </label>

              {checkingInvite && (
                <p className="text-[11px] text-[#7A7973]">Se verifică invitația…</p>
              )}
              {inviteCheck && !checkingInvite && (
                <div
                  className={`flex items-center gap-1.5 rounded-xl border px-3 py-2 text-[11.5px] ${
                    inviteCheck.valid
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : 'border-red-200 bg-red-50 text-red-800'
                  }`}
                >
                  {inviteCheck.valid ? (
                    <>
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                      <span>
                        Invitație validă de la <strong>{inviteCheck.invitation?.invitedByName}</strong>
                      </span>
                    </>
                  ) : (
                    <>
                      <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                      <span>{inviteCheck.reason || 'Cod invalid'}</span>
                    </>
                  )}
                </div>
              )}

              <label className="block text-xs font-medium text-[#4A4A46]">
                Nume complet
                <input
                  type="text"
                  required
                  value={signupName}
                  onChange={(e) => setSignupName(e.target.value)}
                  placeholder="ex. Radu Marinescu"
                  className="mt-1 w-full rounded-xl border border-[#DFDED7] bg-[#FAFAF7] px-3 py-2 text-sm text-[#141414] focus:border-[#141414] focus:bg-white focus:outline-none"
                />
              </label>

              <label className="block text-xs font-medium text-[#4A4A46]">
                Email
                <input
                  type="email"
                  required
                  value={signupEmail}
                  onChange={(e) => setSignupEmail(e.target.value)}
                  placeholder="radu@companie.ro"
                  className="mt-1 w-full rounded-xl border border-[#DFDED7] bg-[#FAFAF7] px-3 py-2 text-sm text-[#141414] focus:border-[#141414] focus:bg-white focus:outline-none"
                />
              </label>

              <label className="block text-xs font-medium text-[#4A4A46]">
                Parolă (min. 6 caractere)
                <input
                  type="password"
                  required
                  minLength={6}
                  value={signupPassword}
                  onChange={(e) => setSignupPassword(e.target.value)}
                  placeholder="••••••••"
                  className="mt-1 w-full rounded-xl border border-[#DFDED7] bg-[#FAFAF7] px-3 py-2 text-sm text-[#141414] focus:border-[#141414] focus:bg-white focus:outline-none"
                />
              </label>

              <button
                type="submit"
                disabled={submitting || (inviteCheck !== null && !inviteCheck.valid)}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#141414] py-2.5 text-sm font-semibold text-white transition hover:bg-[#2A2A2A] disabled:opacity-60"
              >
                {submitting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <UserPlus className="h-4 w-4" />
                )}
                <span>Creează cont Membru</span>
              </button>
            </form>
          )}
        </div>

        {/* 1-tap synced demo accounts */}
        <div className="rounded-3xl border border-[#EAEAE4] bg-white p-4">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-[#8A8983]">
            Conectare rapidă · Conturi sincronizate
          </div>
          <div className="mt-2.5 grid grid-cols-2 gap-2">
            {DEMO_ACCOUNTS.map((acc) => {
              const Icon = acc.icon;
              return (
                <button
                  key={acc.email}
                  type="button"
                  disabled={submitting}
                  onClick={() => void handleQuickLogin(acc.email, acc.password)}
                  className="flex flex-col items-start rounded-2xl border border-[#E7E6E0] bg-[#FAFAF7] p-2.5 text-left transition hover:border-[#141414] hover:bg-white active:scale-[0.98] disabled:opacity-50"
                >
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-[#141414]">
                    <Icon className="h-3.5 w-3.5 text-[#52524E]" />
                    <span>{acc.label}</span>
                  </div>
                  <span className="mt-0.5 text-[10.5px] text-[#7A7973]">{acc.detail}</span>
                  <span className="mt-1 font-mono text-[10px] text-[#8A8983]">{acc.email}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
