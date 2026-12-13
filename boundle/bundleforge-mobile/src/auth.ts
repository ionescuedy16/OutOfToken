import type { MobileAccount } from './types';

async function parseJson<T>(res: Response): Promise<T> {
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export async function fetchCurrentMobileUser(): Promise<MobileAccount | null> {
  try {
    const res = await fetch('/api/auth/me', { credentials: 'same-origin' });
    if (!res.ok) return null;
    const data = (await res.json()) as { user?: MobileAccount | null };
    return data.user ?? null;
  } catch {
    return null;
  }
}

export async function loginMobileAccount(
  email: string,
  password: string,
  rememberMe = true
): Promise<MobileAccount> {
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, rememberMe }),
  });
  const data = await parseJson<{ user: MobileAccount }>(res);
  return data.user;
}

export async function logoutMobileAccount(): Promise<void> {
  await fetch('/api/auth/logout', {
    method: 'POST',
    credentials: 'same-origin',
  });
}

export interface MobileInviteVerifyResult {
  valid: boolean;
  reason?: string;
  invitation?: {
    code: string;
    email?: string;
    invitedByName: string;
    expiresAt: string;
  };
}

export async function verifyMobileInviteCode(
  code: string
): Promise<MobileInviteVerifyResult> {
  const res = await fetch(
    `/api/auth/invitations/verify?code=${encodeURIComponent(code.trim())}`,
    { credentials: 'same-origin' }
  );
  return parseJson<MobileInviteVerifyResult>(res);
}

export async function signupMobileWithInvite(input: {
  inviteCode: string;
  name: string;
  email: string;
  password: string;
}): Promise<MobileAccount> {
  const res = await fetch('/api/auth/signup', {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  const data = await parseJson<{ user: MobileAccount }>(res);
  return data.user;
}
