import { apiUrl } from './apiBase';
import type { Account, Invitation, UserRole } from '../types';

const SESSION_STORAGE_KEY = 'boundle_session_token_v1';
const REMEMBERED_EMAIL_KEY = 'boundle_remembered_email_v1';

export function getRememberedEmail(): string {
  try {
    return localStorage.getItem(REMEMBERED_EMAIL_KEY) ?? '';
  } catch {
    return '';
  }
}

function getStoredToken(): string | null {
  try {
    return localStorage.getItem(SESSION_STORAGE_KEY) || sessionStorage.getItem(SESSION_STORAGE_KEY);
  } catch {
    return null;
  }
}

function setStoredToken(token: string | null, rememberMe = true) {
  try {
    if (!token) {
      localStorage.removeItem(SESSION_STORAGE_KEY);
      sessionStorage.removeItem(SESSION_STORAGE_KEY);
    } else if (rememberMe) {
      localStorage.setItem(SESSION_STORAGE_KEY, token);
      sessionStorage.removeItem(SESSION_STORAGE_KEY);
    } else {
      sessionStorage.setItem(SESSION_STORAGE_KEY, token);
      localStorage.removeItem(SESSION_STORAGE_KEY);
    }
  } catch {
    // ignore storage errors
  }
}

function authHeaders(extra?: Record<string, string>): Record<string, string> {
  const token = getStoredToken();
  return {
    ...(extra ?? {}),
    ...(token ? { 'X-Boundle-Session': token } : {}),
  };
}

async function parseJson<T>(res: Response): Promise<T> {
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export async function fetchCurrentUser(): Promise<Account | null> {
  // Retry briefly while the silent local Vite server finishes booting on desktop cold start
  for (let attempt = 0; attempt < 10; attempt++) {
    try {
      const res = await fetch(apiUrl('/api/auth/me'), {
        credentials: 'include',
        headers: authHeaders(),
      });
      if (!res.ok) return null;
      const data = (await res.json()) as { user?: Account | null };
      return data.user ?? null;
    } catch {
      if (attempt === 9) return null;
      await new Promise((r) => setTimeout(r, 450));
    }
  }
  return null;
}

export async function loginAccount(
  email: string,
  password: string,
  rememberMe = true
): Promise<Account> {
  const res = await fetch(apiUrl('/api/auth/login'), {
    method: 'POST',
    credentials: 'include',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ email, password, rememberMe }),
  });
  const data = await parseJson<{ user: Account; token?: string }>(res);
  if (data.token) setStoredToken(data.token, rememberMe);
  try {
    if (rememberMe) localStorage.setItem(REMEMBERED_EMAIL_KEY, email.trim());
    else localStorage.removeItem(REMEMBERED_EMAIL_KEY);
  } catch {
    // ignore
  }
  return data.user;
}

export async function logoutAccount(): Promise<void> {
  await fetch(apiUrl('/api/auth/logout'), {
    method: 'POST',
    credentials: 'include',
    headers: authHeaders(),
  }).catch(() => {});
  setStoredToken(null);
}

export interface InvitationVerifyResult {
  valid: boolean;
  reason?: string;
  invitation?: {
    code: string;
    email?: string;
    invitedByName: string;
    expiresAt: string;
  };
}

export async function verifyInvitationCode(code: string): Promise<InvitationVerifyResult> {
  const res = await fetch(
    apiUrl(`/api/auth/invitations/verify?code=${encodeURIComponent(code.trim())}`),
    { credentials: 'include', headers: authHeaders() }
  );
  return parseJson<InvitationVerifyResult>(res);
}

export async function signupWithInvitation(input: {
  inviteCode: string;
  name: string;
  email: string;
  password: string;
}): Promise<Account> {
  const res = await fetch(apiUrl('/api/auth/signup'), {
    method: 'POST',
    credentials: 'include',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify(input),
  });
  const data = await parseJson<{ user: Account; token?: string }>(res);
  if (data.token) setStoredToken(data.token);
  return data.user;
}

export async function fetchAccountsAndInvitations(): Promise<{
  accounts: Account[];
  invitations: Invitation[];
}> {
  const res = await fetch(apiUrl('/api/auth/accounts'), {
    credentials: 'include',
    headers: authHeaders(),
  });
  return parseJson<{ accounts: Account[]; invitations: Invitation[] }>(res);
}

export async function createMemberInvitation(email?: string): Promise<Invitation> {
  const res = await fetch(apiUrl('/api/auth/invitations'), {
    method: 'POST',
    credentials: 'include',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ email: email?.trim() || undefined }),
  });
  const data = await parseJson<{ invitation: Invitation }>(res);
  return data.invitation;
}

export async function revokeMemberInvitation(invitationId: string): Promise<Invitation> {
  const res = await fetch(apiUrl('/api/auth/invitations/revoke'), {
    method: 'POST',
    credentials: 'include',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ invitationId }),
  });
  const data = await parseJson<{ invitation: Invitation }>(res);
  return data.invitation;
}

export async function updateAccountRole(
  accountId: string,
  role: UserRole,
  department?: string
): Promise<Account> {
  const res = await fetch(apiUrl('/api/auth/accounts/role'), {
    method: 'POST',
    credentials: 'include',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ accountId, role, department }),
  });
  const data = await parseJson<{ account: Account }>(res);
  return data.account;
}

export async function deleteAccountById(accountId: string): Promise<void> {
  const res = await fetch(apiUrl('/api/auth/accounts/delete'), {
    method: 'POST',
    credentials: 'include',
    headers: authHeaders({ 'Content-Type': 'application/json' }),
    body: JSON.stringify({ accountId }),
  });
  await parseJson<{ ok: boolean }>(res);
}
