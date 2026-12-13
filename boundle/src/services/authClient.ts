import type { Account, Invitation, UserRole } from '../types';

async function parseJson<T>(res: Response): Promise<T> {
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export async function fetchCurrentUser(): Promise<Account | null> {
  const res = await fetch('/api/auth/me', { credentials: 'same-origin' });
  if (!res.ok) return null;
  const data = (await res.json()) as { user?: Account | null };
  return data.user ?? null;
}

export async function loginAccount(
  email: string,
  password: string,
  rememberMe = true
): Promise<Account> {
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, rememberMe }),
  });
  const data = await parseJson<{ user: Account }>(res);
  return data.user;
}

export async function logoutAccount(): Promise<void> {
  await fetch('/api/auth/logout', {
    method: 'POST',
    credentials: 'same-origin',
  });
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
    `/api/auth/invitations/verify?code=${encodeURIComponent(code.trim())}`,
    { credentials: 'same-origin' }
  );
  return parseJson<InvitationVerifyResult>(res);
}

export async function signupWithInvitation(input: {
  inviteCode: string;
  name: string;
  email: string;
  password: string;
}): Promise<Account> {
  const res = await fetch('/api/auth/signup', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  const data = await parseJson<{ user: Account }>(res);
  return data.user;
}

export async function fetchAccountsAndInvitations(): Promise<{
  accounts: Account[];
  invitations: Invitation[];
}> {
  const res = await fetch('/api/auth/accounts', { credentials: 'same-origin' });
  return parseJson<{ accounts: Account[]; invitations: Invitation[] }>(res);
}

export async function createMemberInvitation(email?: string): Promise<Invitation> {
  const res = await fetch('/api/auth/invitations', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: email?.trim() || undefined }),
  });
  const data = await parseJson<{ invitation: Invitation }>(res);
  return data.invitation;
}

export async function revokeMemberInvitation(invitationId: string): Promise<Invitation> {
  const res = await fetch('/api/auth/invitations/revoke', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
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
  const res = await fetch('/api/auth/accounts/role', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ accountId, role, department }),
  });
  const data = await parseJson<{ account: Account }>(res);
  return data.account;
}

export async function deleteAccountById(accountId: string): Promise<void> {
  const res = await fetch('/api/auth/accounts/delete', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ accountId }),
  });
  await parseJson<{ ok: boolean }>(res);
}
