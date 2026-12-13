import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Account, Invitation, UserRole } from '../src/types';

export const SESSION_COOKIE_NAME = 'bf_session';
const SESSION_TTL_MS = 24 * 60 * 60 * 1000;
const REMEMBER_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

interface StoredAccount extends Account {
  passwordHash: string;
  passwordSalt: string;
}

interface SessionRecord {
  token: string;
  accountId: string;
  createdAt: number;
  expiresAt: number;
}

interface AuthStoreData {
  accounts: StoredAccount[];
  invitations: Invitation[];
  sessions: Record<string, SessionRecord>;
}

export interface AuthError extends Error {
  status: number;
}

function makeAuthError(status: number, message: string): AuthError {
  const err = new Error(message) as AuthError;
  err.status = status;
  return err;
}

function initialsFor(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2);
  const chars = parts.map((p) => p[0]?.toUpperCase() ?? '').join('');
  return chars || 'US';
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function hashPassword(password: string, salt?: string): { hash: string; salt: string } {
  const actualSalt = salt ?? crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, actualSalt, 64).toString('hex');
  return { hash: derived, salt: actualSalt };
}

function verifyPassword(password: string, salt: string, expectedHash: string): boolean {
  const derived = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(expectedHash, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

function toPublicAccount(acc: StoredAccount): Account {
  return {
    id: acc.id,
    name: acc.name,
    email: acc.email,
    initials: acc.initials,
    role: acc.role,
    department: acc.role === 'departmentAdmin' ? acc.department : undefined,
    createdAt: acc.createdAt,
    invitedBy: acc.invitedBy,
  };
}

function normalizeRole(role: string): UserRole | null {
  if (role === 'admin' || role === 'super_admin') return 'admin';
  if (role === 'departmentAdmin' || role === 'dept_admin') return 'departmentAdmin';
  if (role === 'member') return 'member';
  return null;
}

function generateInviteCode(): string {
  const raw = crypto.randomBytes(6).toString('hex').toUpperCase();
  return `INV-${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
}

function createSeedStore(): AuthStoreData {
  const now = new Date().toISOString();

  const makeSeedAccount = (
    id: string,
    name: string,
    email: string,
    password: string,
    role: UserRole,
    department?: string
  ): StoredAccount => {
    const { hash, salt } = hashPassword(password);
    return {
      id,
      name,
      email: normalizeEmail(email),
      initials: initialsFor(name),
      role,
      department: role === 'departmentAdmin' ? department : undefined,
      createdAt: now,
      passwordHash: hash,
      passwordSalt: salt,
    };
  };

  return {
    accounts: [
      makeSeedAccount('acc-admin-1', 'Alex Ionescu', 'admin@boundle.io', 'admin123', 'admin'),
      makeSeedAccount(
        'acc-dept-marketing',
        'Ioana Stan',
        'marketing@boundle.io',
        'dept123',
        'departmentAdmin',
        'Marketing'
      ),
      makeSeedAccount(
        'acc-dept-product',
        'Andrei Radu',
        'product@boundle.io',
        'dept123',
        'departmentAdmin',
        'Product & Tech'
      ),
      makeSeedAccount('acc-member-1', 'Maria Popescu', 'maria@boundle.io', 'member123', 'member'),
    ],
    invitations: [],
    sessions: {},
  };
}

export class AuthStore {
  private readonly storePath: string;
  private data: AuthStoreData;

  constructor(storePath?: string) {
    this.storePath =
      storePath ?? path.resolve(process.cwd(), '.bundleforge', 'accounts.json');
    this.data = this.load();
  }

  private load(): AuthStoreData {
    try {
      if (fs.existsSync(this.storePath)) {
        const raw = fs.readFileSync(this.storePath, 'utf8');
        const parsed = JSON.parse(raw) as Partial<AuthStoreData>;
        if (Array.isArray(parsed.accounts) && parsed.accounts.length > 0) {
          const accounts = parsed.accounts
            .map((a) => {
              const role = normalizeRole(a.role);
              if (!role) return null;
              return {
                ...a,
                role,
                department: role === 'departmentAdmin' ? a.department : undefined,
              } as StoredAccount;
            })
            .filter((a): a is StoredAccount => a !== null);

          if (accounts.some((a) => a.role === 'admin')) {
            return {
              accounts,
              invitations: Array.isArray(parsed.invitations) ? parsed.invitations : [],
              sessions:
                parsed.sessions && typeof parsed.sessions === 'object'
                  ? parsed.sessions
                  : {},
            };
          }
        }
      }
    } catch {
      // Fall back to clean seed store
    }
    const seeded = createSeedStore();
    this.data = seeded;
    this.persist();
    return seeded;
  }

  private persist() {
    try {
      fs.mkdirSync(path.dirname(this.storePath), { recursive: true });
      fs.writeFileSync(this.storePath, JSON.stringify(this.data, null, 2), 'utf8');
    } catch {
      // Non-fatal in dev
    }
  }

  private pruneExpiredSessions() {
    const now = Date.now();
    let changed = false;
    for (const [token, session] of Object.entries(this.data.sessions)) {
      if (session.expiresAt <= now) {
        delete this.data.sessions[token];
        changed = true;
      }
    }
    if (changed) this.persist();
  }

  private createSession(accountId: string, rememberMe = true): string {
    this.pruneExpiredSessions();
    const token = crypto.randomBytes(32).toString('hex');
    const now = Date.now();
    this.data.sessions[token] = {
      token,
      accountId,
      createdAt: now,
      expiresAt: now + (rememberMe ? REMEMBER_SESSION_TTL_MS : SESSION_TTL_MS),
    };
    this.persist();
    return token;
  }

  getAccountBySessionToken(token: string | null | undefined): Account | null {
    if (!token) return null;
    const session = this.data.sessions[token];
    if (!session) return null;
    if (session.expiresAt <= Date.now()) {
      delete this.data.sessions[token];
      this.persist();
      return null;
    }
    const acc = this.data.accounts.find((a) => a.id === session.accountId);
    if (!acc) return null;
    return toPublicAccount(acc);
  }

  login(email: string, password: string, rememberMe = true): { account: Account; token: string } {
    const normalized = normalizeEmail(email);
    if (!normalized || !password) {
      throw makeAuthError(400, 'Email and password are required.');
    }
    const found = this.data.accounts.find((a) => a.email === normalized);
    if (!found || !verifyPassword(password, found.passwordSalt, found.passwordHash)) {
      throw makeAuthError(401, 'Invalid email or password.');
    }
    const token = this.createSession(found.id, rememberMe);
    return { account: toPublicAccount(found), token };
  }

  logout(token: string | null | undefined): void {
    if (!token) return;
    if (this.data.sessions[token]) {
      delete this.data.sessions[token];
      this.persist();
    }
  }

  verifyInvitation(code: string): {
    valid: boolean;
    reason?: string;
    invitation?: {
      code: string;
      email?: string;
      invitedByName: string;
      expiresAt: string;
    };
  } {
    const normalizedCode = code.trim().toUpperCase();
    if (!normalizedCode) {
      return { valid: false, reason: 'An invitation code is required to sign up.' };
    }
    const invite = this.data.invitations.find((inv) => inv.code === normalizedCode);
    if (!invite) {
      return { valid: false, reason: 'Invitation code not found.' };
    }
    if (invite.status === 'revoked') {
      return { valid: false, reason: 'This invitation has been revoked by an admin.' };
    }
    if (invite.status === 'accepted') {
      return { valid: false, reason: 'This invitation has already been used.' };
    }
    if (new Date(invite.expiresAt).getTime() <= Date.now()) {
      return { valid: false, reason: 'This invitation has expired.' };
    }
    return {
      valid: true,
      invitation: {
        code: invite.code,
        email: invite.email,
        invitedByName: invite.invitedByName,
        expiresAt: invite.expiresAt,
      },
    };
  }

  signupWithInvitation(input: {
    inviteCode: string;
    name: string;
    email: string;
    password: string;
  }): { account: Account; token: string } {
    const code = (input.inviteCode ?? '').trim().toUpperCase();
    const check = this.verifyInvitation(code);
    if (!check.valid) {
      throw makeAuthError(403, check.reason || 'Member signup requires a valid invitation.');
    }

    const invite = this.data.invitations.find((inv) => inv.code === code)!;
    const cleanName = (input.name ?? '').trim();
    const cleanEmail = normalizeEmail(input.email ?? '');
    const password = input.password ?? '';

    if (cleanName.length < 2) {
      throw makeAuthError(400, 'Please enter your full name (at least 2 characters).');
    }
    if (!cleanEmail || !cleanEmail.includes('@')) {
      throw makeAuthError(400, 'Please enter a valid email address.');
    }
    if (password.length < 6) {
      throw makeAuthError(400, 'Password must be at least 6 characters.');
    }
    if (invite.email && normalizeEmail(invite.email) !== cleanEmail) {
      throw makeAuthError(
        403,
        `This invitation is reserved for ${invite.email}.`
      );
    }
    if (this.data.accounts.some((a) => a.email === cleanEmail)) {
      throw makeAuthError(409, 'An account with this email already exists.');
    }

    const { hash, salt } = hashPassword(password);
    const now = new Date().toISOString();
    // Invited members always sign up as 'member' and do NOT have to be assigned to a department.
    const created: StoredAccount = {
      id: `acc-mem-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      name: cleanName,
      email: cleanEmail,
      initials: initialsFor(cleanName),
      role: 'member',
      department: undefined,
      createdAt: now,
      invitedBy: invite.invitedBy,
      passwordHash: hash,
      passwordSalt: salt,
    };

    this.data.accounts.push(created);
    invite.status = 'accepted';
    invite.usedBy = created.id;
    invite.usedByEmail = created.email;
    invite.usedAt = now;

    const token = this.createSession(created.id);
    return { account: toPublicAccount(created), token };
  }

  private requireAdmin(actor: Account | null): Account {
    if (!actor) throw makeAuthError(401, 'Authentication required.');
    if (actor.role !== 'admin') {
      throw makeAuthError(403, 'Only an admin can perform this action.');
    }
    return actor;
  }

  listAccountsAndInvitations(actor: Account | null): {
    accounts: Account[];
    invitations: Invitation[];
  } {
    this.requireAdmin(actor);
    return {
      accounts: this.data.accounts.map(toPublicAccount),
      invitations: [...this.data.invitations].sort(
        (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      ),
    };
  }

  createInvitation(actor: Account | null, email?: string): Invitation {
    const admin = this.requireAdmin(actor);
    const normalizedEmail = email?.trim() ? normalizeEmail(email) : undefined;
    if (normalizedEmail && !normalizedEmail.includes('@')) {
      throw makeAuthError(400, 'If specified, invitation email must be valid.');
    }
    if (
      normalizedEmail &&
      this.data.accounts.some((a) => a.email === normalizedEmail)
    ) {
      throw makeAuthError(409, 'An account with that email already exists.');
    }

    let code = generateInviteCode();
    while (this.data.invitations.some((inv) => inv.code === code)) {
      code = generateInviteCode();
    }

    const now = Date.now();
    const invitation: Invitation = {
      id: `inv-${now}-${crypto.randomBytes(3).toString('hex')}`,
      code,
      email: normalizedEmail,
      invitedBy: admin.id,
      invitedByName: admin.name,
      createdAt: new Date(now).toISOString(),
      expiresAt: new Date(now + INVITATION_TTL_MS).toISOString(),
      status: 'pending',
    };

    this.data.invitations.unshift(invitation);
    this.persist();
    return invitation;
  }

  revokeInvitation(actor: Account | null, invitationId: string): Invitation {
    this.requireAdmin(actor);
    const invite = this.data.invitations.find((inv) => inv.id === invitationId);
    if (!invite) {
      throw makeAuthError(404, 'Invitation not found.');
    }
    if (invite.status !== 'pending') {
      throw makeAuthError(400, `Cannot revoke an invitation that is ${invite.status}.`);
    }
    invite.status = 'revoked';
    this.persist();
    return invite;
  }

  updateAccountRole(
    actor: Account | null,
    accountId: string,
    roleInput: string,
    department?: string
  ): Account {
    this.requireAdmin(actor);
    const nextRole = normalizeRole(roleInput);
    if (!nextRole) {
      throw makeAuthError(400, 'Role must be admin, departmentAdmin, or member.');
    }

    const target = this.data.accounts.find((a) => a.id === accountId);
    if (!target) {
      throw makeAuthError(404, 'Account not found.');
    }

    if (target.role === 'admin' && nextRole !== 'admin') {
      const adminCount = this.data.accounts.filter((a) => a.role === 'admin').length;
      if (adminCount <= 1) {
        throw makeAuthError(400, 'At least one admin account must remain.');
      }
    }

    if (nextRole === 'departmentAdmin') {
      const cleanDept = (department ?? '').trim();
      if (!cleanDept) {
        throw makeAuthError(
          400,
          'A departmentAdmin must be assigned to exactly one department.'
        );
      }
      target.role = 'departmentAdmin';
      target.department = cleanDept;
    } else {
      // admin has access over all departments; member does not have to be assigned to a department
      target.role = nextRole;
      target.department = undefined;
    }

    this.persist();
    return toPublicAccount(target);
  }

  deleteAccount(actor: Account | null, accountId: string): void {
    const admin = this.requireAdmin(actor);
    if (admin.id === accountId) {
      throw makeAuthError(400, 'You cannot delete your own active admin account.');
    }
    const target = this.data.accounts.find((a) => a.id === accountId);
    if (!target) {
      throw makeAuthError(404, 'Account not found.');
    }
    if (target.role === 'admin') {
      const adminCount = this.data.accounts.filter((a) => a.role === 'admin').length;
      if (adminCount <= 1) {
        throw makeAuthError(400, 'At least one admin account must remain.');
      }
    }

    this.data.accounts = this.data.accounts.filter((a) => a.id !== accountId);
    for (const [token, session] of Object.entries(this.data.sessions)) {
      if (session.accountId === accountId) {
        delete this.data.sessions[token];
      }
    }
    this.persist();
  }
}

export const defaultAuthStore = new AuthStore();

export function parseSessionCookie(req: IncomingMessage): string | null {
  const cookieHeader = req.headers.cookie;
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const key = part.slice(0, idx).trim();
    if (key === SESSION_COOKIE_NAME) {
      return decodeURIComponent(part.slice(idx + 1).trim());
    }
  }
  return null;
}

export function setSessionCookie(res: ServerResponse, token: string, rememberMe = true): void {
  const base = `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; HttpOnly; SameSite=Lax`;
  if (rememberMe) {
    const maxAge = Math.floor(REMEMBER_SESSION_TTL_MS / 1000);
    res.setHeader('Set-Cookie', `${base}; Max-Age=${maxAge}`);
  } else {
    res.setHeader('Set-Cookie', base);
  }
}

export function clearSessionCookie(res: ServerResponse): void {
  res.setHeader(
    'Set-Cookie',
    `${SESSION_COOKIE_NAME}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`
  );
}
