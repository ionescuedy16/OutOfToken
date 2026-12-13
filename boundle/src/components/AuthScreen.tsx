import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  Shield,
  Ticket,
  UserPlus,
  Users,
  AlertCircle,
} from 'lucide-react';
import type { Account } from '../types';
import {
  getRememberedEmail,
  loginAccount,
  signupWithInvitation,
  verifyInvitationCode,
  type InvitationVerifyResult,
} from '../services/authClient';

interface AuthScreenProps {
  initialInviteCode?: string;
  onAuthenticated: (account: Account) => void;
}

const DEMO_ACCOUNTS = [
  {
    label: 'Admin General',
    detail: 'All departments & roles',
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
    label: 'Admin Departament · Product & Tech',
    detail: 'Product & Tech + Other',
    email: 'product@boundle.io',
    password: 'dept123',
    icon: Shield,
  },
  {
    label: 'Member',
    detail: 'No department · Ideas & voting',
    email: 'maria@boundle.io',
    password: 'member123',
    icon: Users,
  },
] as const;

const REMEMBER_EMAIL_KEY = 'boundle_remembered_email';
const REMEMBER_PREF_KEY = 'boundle_remember_me';

export function AuthScreen({ initialInviteCode = '', onAuthenticated }: AuthScreenProps) {
  const [mode, setMode] = useState<'login' | 'invite'>(
    initialInviteCode ? 'invite' : 'login'
  );

  // Login state
  const [rememberMe, setRememberMe] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(REMEMBER_PREF_KEY);
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });
  const [loginEmail, setLoginEmail] = useState<string>(() => {
    try {
      return getRememberedEmail() || localStorage.getItem(REMEMBER_EMAIL_KEY) || '';
    } catch {
      return '';
    }
  });
  const [loginPassword, setLoginPassword] = useState('');

  // Invite signup state
  const [inviteCode, setInviteCode] = useState(initialInviteCode);
  const [inviteCheck, setInviteCheck] = useState<InvitationVerifyResult | null>(null);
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
      verifyInvitationCode(trimmed)
        .then((result) => {
          if (cancelled) return;
          setInviteCheck(result);
          if (result.valid && result.invitation?.email) {
            setSignupEmail(result.invitation.email);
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
      const account = await loginAccount(loginEmail, loginPassword, rememberMe);
      try {
        localStorage.setItem(REMEMBER_PREF_KEY, String(rememberMe));
        if (rememberMe) {
          localStorage.setItem(REMEMBER_EMAIL_KEY, loginEmail.trim());
        } else {
          localStorage.removeItem(REMEMBER_EMAIL_KEY);
        }
      } catch {
        // Ignore storage errors
      }
      onAuthenticated(account);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign in failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleInviteSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const account = await signupWithInvitation({
        inviteCode,
        name: signupName,
        email: signupEmail,
        password: signupPassword,
      });
      // Remove ?invite=... from URL cleanly after accepting
      const url = new URL(window.location.href);
      if (url.searchParams.has('invite')) {
        url.searchParams.delete('invite');
        window.history.replaceState({}, '', url.toString());
      }
      onAuthenticated(account);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invitation sign up failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const lockedInviteEmail = inviteCheck?.valid ? inviteCheck.invitation?.email : undefined;

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-[#F6F5EF] px-4 py-10 text-[#141414]">
      <div className="w-full max-w-md space-y-5">
        <div className="flex flex-col items-center text-center">
          <img
            src="/boundle-logo.png"
            alt="Boundle"
            className="h-7 w-auto object-contain"
          />
          <p className="mt-2 text-xs font-medium text-[#62625E]">
            Idea-to-Bundle Workspace · Role-Based Access Control
          </p>
        </div>

        <div className="rounded-2xl border border-[#E7E6E0] bg-white p-6 shadow-sm">
          {/* Mode Switcher */}
          <div className="grid grid-cols-2 gap-1 rounded-xl border border-[#EAEAE4] bg-[#F6F5EF] p-1">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setError('');
              }}
              className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition ${
                mode === 'login'
                  ? 'bg-white text-[#141414] shadow-xs'
                  : 'text-[#62625E] hover:text-[#141414]'
              }`}
            >
              <Lock className="h-3.5 w-3.5" />
              Sign In
            </button>
            <button
              type="button"
              onClick={() => {
                setMode('invite');
                setError('');
              }}
              className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition ${
                mode === 'invite'
                  ? 'bg-white text-[#141414] shadow-xs'
                  : 'text-[#62625E] hover:text-[#141414]'
              }`}
            >
              <Ticket className="h-3.5 w-3.5" />
              Member Invite Sign Up
            </button>
          </div>

          {error && (
            <div
              role="alert"
              className="mt-4 flex items-start gap-2 rounded-xl border border-[#F5C7C7] bg-[#FEF0F0] px-3.5 py-2.5 text-xs text-[#991B1B]"
            >
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {mode === 'login' ? (
            <form onSubmit={handleLogin} className="mt-5 space-y-4">
              <div>
                <label className="mb-1.5 block text-xs font-medium text-[#4A4A46]">
                  Email
                </label>
                <div className="relative">
                  <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8A8983]" />
                  <input
                    type="email"
                    required
                    value={loginEmail}
                    onChange={(e) => setLoginEmail(e.target.value)}
                    placeholder="you@company.io"
                    className="w-full rounded-xl border border-[#DFDED7] bg-[#FAFAF7] py-2.5 pl-9 pr-3 text-sm text-[#141414] placeholder-[#8A8983] focus:border-[#141414] focus:bg-white focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-[#4A4A46]">
                  Password
                </label>
                <div className="relative">
                  <KeyRound className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8A8983]" />
                  <input
                    type="password"
                    required
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                    placeholder="••••••••"
                    className="w-full rounded-xl border border-[#DFDED7] bg-[#FAFAF7] py-2.5 pl-9 pr-3 text-sm text-[#141414] placeholder-[#8A8983] focus:border-[#141414] focus:bg-white focus:outline-none"
                  />
                </div>
              </div>

              <label className="flex cursor-pointer items-center gap-2 text-xs text-[#52524E] select-none">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                  className="h-4 w-4 rounded border-[#DFDED7] accent-[#141414]"
                />
                <span>Remember me (păstrează sesiunea 30 de zile)</span>
              </label>

              <button
                type="submit"
                disabled={submitting}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#141414] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#2A2A2A] disabled:opacity-60"
              >
                {submitting && <Loader2 className="h-4 w-4 animate-spin" />}
                Sign In
              </button>
            </form>
          ) : (
            <form onSubmit={handleInviteSignup} className="mt-5 space-y-3.5">
              <div className="rounded-xl border border-[#E7E6E0] bg-[#F6F5EF] px-3.5 py-2.5 text-xs leading-relaxed text-[#52524E]">
                <strong className="text-[#141414]">Invitation-only member signup.</strong>{' '}
                New members join with an invitation code from an Admin—no department assignment is required, and you can submit ideas immediately.
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-[#4A4A46]">
                  Invitation Code *
                </label>
                <input
                  type="text"
                  required
                  value={inviteCode}
                  onChange={(e) => setInviteCode(e.target.value.toUpperCase())}
                  placeholder="INV-XXXX-XXXX"
                  className="w-full rounded-xl border border-[#DFDED7] bg-[#FAFAF7] px-3 py-2 font-mono text-sm uppercase tracking-wider text-[#141414] placeholder-[#8A8983] focus:border-[#141414] focus:bg-white focus:outline-none"
                />
                {checkingInvite && (
                  <p className="mt-1.5 flex items-center gap-1.5 text-[11.5px] text-[#7A7973]">
                    <Loader2 className="h-3 w-3 animate-spin" />
                    Checking invitation…
                  </p>
                )}
                {!checkingInvite && inviteCheck && (
                  <p
                    className={`mt-1.5 flex items-center gap-1.5 text-[11.5px] font-medium ${
                      inviteCheck.valid ? 'text-[#166534]' : 'text-[#991B1B]'
                    }`}
                  >
                    {inviteCheck.valid ? (
                      <>
                        <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                        <span>
                          Valid invitation from {inviteCheck.invitation?.invitedByName}
                          {inviteCheck.invitation?.email
                            ? ` for ${inviteCheck.invitation.email}`
                            : ''}
                        </span>
                      </>
                    ) : (
                      <>
                        <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                        <span>{inviteCheck.reason}</span>
                      </>
                    )}
                  </p>
                )}
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-[#4A4A46]">
                  Full Name *
                </label>
                <input
                  type="text"
                  required
                  value={signupName}
                  onChange={(e) => setSignupName(e.target.value)}
                  placeholder="e.g. Elena Dumitru"
                  className="w-full rounded-xl border border-[#DFDED7] bg-[#FAFAF7] px-3 py-2 text-sm text-[#141414] placeholder-[#8A8983] focus:border-[#141414] focus:bg-white focus:outline-none"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-[#4A4A46]">
                  Email *
                </label>
                <input
                  type="email"
                  required
                  readOnly={Boolean(lockedInviteEmail)}
                  value={signupEmail}
                  onChange={(e) => setSignupEmail(e.target.value)}
                  placeholder="elena@company.io"
                  className="w-full rounded-xl border border-[#DFDED7] bg-[#FAFAF7] px-3 py-2 text-sm text-[#141414] placeholder-[#8A8983] focus:border-[#141414] focus:bg-white focus:outline-none read-only:bg-[#ECEBE4] read-only:text-[#52524E]"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-medium text-[#4A4A46]">
                  Password * (min 6 chars)
                </label>
                <input
                  type="password"
                  required
                  minLength={6}
                  value={signupPassword}
                  onChange={(e) => setSignupPassword(e.target.value)}
                  placeholder="Choose a password"
                  className="w-full rounded-xl border border-[#DFDED7] bg-[#FAFAF7] px-3 py-2 text-sm text-[#141414] placeholder-[#8A8983] focus:border-[#141414] focus:bg-white focus:outline-none"
                />
              </div>

              <label className="flex cursor-pointer items-center gap-2 text-xs text-[#4A4A46] select-none">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                  className="h-3.5 w-3.5 rounded accent-[#141414]"
                />
                <span>Remember me (keep me signed in)</span>
              </label>

              <button
                type="submit"
                disabled={submitting || (inviteCheck !== null && !inviteCheck.valid)}
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#141414] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#2A2A2A] disabled:opacity-50"
              >
                {submitting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <UserPlus className="h-4 w-4" />
                )}
                Create Member Account
              </button>
            </form>
          )}
        </div>

        {/* Quick-fill seeded accounts for testing all 3 roles */}
        {mode === 'login' && (
          <div className="rounded-2xl border border-[#E7E6E0] bg-white p-4">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-[#7A7973]">
              Quick-fill seeded accounts
            </div>
            <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
              {DEMO_ACCOUNTS.map((acc) => {
                const Icon = acc.icon;
                return (
                  <button
                    key={acc.email}
                    type="button"
                    onClick={() => {
                      setLoginEmail(acc.email);
                      setLoginPassword(acc.password);
                      setError('');
                    }}
                    className="flex items-start gap-2 rounded-xl border border-[#EAEAE4] bg-[#FAFAF7] p-2.5 text-left transition hover:border-[#141414] hover:bg-white"
                  >
                    <Icon className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#141414]" />
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold text-[#141414]">
                        {acc.label}
                      </div>
                      <div className="truncate text-[10.5px] text-[#7A7973]">{acc.detail}</div>
                      <div className="truncate font-mono text-[10px] text-[#8A8983]">
                        {acc.email}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
