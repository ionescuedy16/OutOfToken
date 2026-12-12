import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { AuthStore } from './auth.ts';
import { getSharedState, setSharedWorkspaces } from './sharedState.ts';

function makeTempStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'boundle-auth-test-'));
  const file = path.join(dir, 'accounts.json');
  const store = new AuthStore(file);
  return {
    store,
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}

test('seeded accounts cover admin, departmentAdmin (1 dept), and member (no dept)', () => {
  const { store, cleanup } = makeTempStore();
  try {
    const adminLogin = store.login('admin@boundle.io', 'admin123');
    assert.equal(adminLogin.account.role, 'admin');
    assert.equal(adminLogin.account.department, undefined);
    assert.equal('passwordHash' in adminLogin.account, false);

    const deptLogin = store.login('marketing@boundle.io', 'dept123');
    assert.equal(deptLogin.account.role, 'departmentAdmin');
    assert.equal(deptLogin.account.department, 'Marketing');

    const memberLogin = store.login('maria@boundle.io', 'member123');
    assert.equal(memberLogin.account.role, 'member');
    assert.equal(memberLogin.account.department, undefined);

    assert.throws(() => store.login('admin@boundle.io', 'wrong'), /Invalid email or password/);
  } finally {
    cleanup();
  }
});

test('members can only sign up via valid single-use admin invitation and do not require a department', () => {
  const { store, cleanup } = makeTempStore();
  try {
    const { account: admin } = store.login('admin@boundle.io', 'admin123');
    const { account: deptAdmin } = store.login('marketing@boundle.io', 'dept123');
    const { account: existingMember } = store.login('maria@boundle.io', 'member123');

    // Signup without an invitation fails
    assert.throws(
      () =>
        store.signupWithInvitation({
          inviteCode: '',
          name: 'Uninvited User',
          email: 'uninvited@boundle.io',
          password: 'password123',
        }),
      /invitation/i
    );
    assert.throws(
      () =>
        store.signupWithInvitation({
          inviteCode: 'INV-FAKE-CODE',
          name: 'Uninvited User',
          email: 'uninvited@boundle.io',
          password: 'password123',
        }),
      /not found/i
    );

    // Non-admins cannot create invitations
    assert.throws(() => store.createInvitation(deptAdmin), /Only an admin/);
    assert.throws(() => store.createInvitation(existingMember), /Only an admin/);

    // Admin creates an email-locked invitation
    const lockedInvite = store.createInvitation(admin, 'elena@company.io');
    assert.equal(lockedInvite.status, 'pending');

    // Wrong email cannot redeem email-locked invitation
    assert.throws(
      () =>
        store.signupWithInvitation({
          inviteCode: lockedInvite.code,
          name: 'Wrong Person',
          email: 'other@company.io',
          password: 'password123',
        }),
      /reserved for elena@company\.io/i
    );

    // Matching email signs up as member with NO department assigned
    const { account: newMember, token } = store.signupWithInvitation({
      inviteCode: lockedInvite.code,
      name: 'Elena Dumitru',
      email: 'elena@company.io',
      password: 'password123',
    });
    assert.equal(newMember.role, 'member');
    assert.equal(newMember.department, undefined);
    assert.equal(store.getAccountBySessionToken(token)?.id, newMember.id);

    // Single-use: invitation cannot be reused
    assert.throws(
      () =>
        store.signupWithInvitation({
          inviteCode: lockedInvite.code,
          name: 'Second User',
          email: 'second@company.io',
          password: 'password123',
        }),
      /already been used/i
    );

    // Revoked invitation cannot be redeemed
    const revokedInvite = store.createInvitation(admin);
    store.revokeInvitation(admin, revokedInvite.id);
    assert.throws(
      () =>
        store.signupWithInvitation({
          inviteCode: revokedInvite.code,
          name: 'Late User',
          email: 'late@company.io',
          password: 'password123',
        }),
      /revoked/i
    );
  } finally {
    cleanup();
  }
});

test('only admin decides who is departmentAdmin and departmentAdmin must have exactly one department', () => {
  const { store, cleanup } = makeTempStore();
  try {
    const { account: admin } = store.login('admin@boundle.io', 'admin123');
    const { account: deptAdmin } = store.login('marketing@boundle.io', 'dept123');
    const { account: member } = store.login('maria@boundle.io', 'member123');

    // departmentAdmin and member cannot appoint departmentAdmin
    assert.throws(
      () => store.updateAccountRole(deptAdmin, member.id, 'departmentAdmin', 'Marketing'),
      /Only an admin/
    );
    assert.throws(
      () => store.updateAccountRole(member, member.id, 'departmentAdmin', 'Marketing'),
      /Only an admin/
    );

    // Admin cannot make someone departmentAdmin without specifying a department
    assert.throws(
      () => store.updateAccountRole(admin, member.id, 'departmentAdmin', ''),
      /exactly one department/i
    );

    // Admin promotes member to departmentAdmin for Financiar
    const promoted = store.updateAccountRole(admin, member.id, 'departmentAdmin', 'Financiar');
    assert.equal(promoted.role, 'departmentAdmin');
    assert.equal(promoted.department, 'Financiar');

    // Admin can demote back to member (clears department)
    const demoted = store.updateAccountRole(admin, member.id, 'member');
    assert.equal(demoted.role, 'member');
    assert.equal(demoted.department, undefined);

    // Admin cannot demote the last remaining admin
    assert.throws(
      () => store.updateAccountRole(admin, admin.id, 'member'),
      /At least one admin/i
    );
  } finally {
    cleanup();
  }
});

test('departmentAdmin only modifies their single department and everybody can submit ideas', () => {
  const { store, cleanup } = makeTempStore();
  try {
    const { account: admin } = store.login('admin@boundle.io', 'admin123');
    const { account: marketingAdmin } = store.login('marketing@boundle.io', 'dept123');
    const { account: member } = store.login('maria@boundle.io', 'member123');

    const initial = getSharedState();
    const originalWorkspaces = structuredClone(initial.workspaces);
    const bibleChat = originalWorkspaces.find((w) => w.id === 'ws-bible-chat');
    assert.ok(bibleChat);

    // 1. departmentAdmin (Marketing) attempts to delete Product & Tech bundle AND add a Marketing idea
    const deptAttempt = structuredClone(originalWorkspaces).map((ws) => {
      if (ws.id !== 'ws-bible-chat') return ws;
      return {
        ...ws,
        departments: ['Hacked Dept'],
        bundles: [], // tries to delete Product & Tech bundle
        ideas: [
          {
            id: 'idea-mkt-1',
            text: 'Run referral campaign for youth groups',
            author: marketingAdmin.name,
            department: 'Marketing',
            createdAt: 'Just now',
            status: 'pending',
            feasibilityScore: 8.1,
            aiReasoning: 'Strong growth lever',
            tags: ['marketing'],
          },
          ...ws.ideas,
        ],
      };
    });

    const afterDept = setSharedWorkspaces(deptAttempt, undefined, marketingAdmin);
    const wsAfterDept = afterDept.workspaces.find((w) => w.id === 'ws-bible-chat');
    assert.ok(wsAfterDept);
    // Departments list must NOT be modified by departmentAdmin
    assert.deepEqual(wsAfterDept.departments, bibleChat.departments);
    // Product & Tech bundle MUST still exist untouched
    assert.equal(wsAfterDept.bundles.some((b) => b.id === 'bc-bundle-1'), true);
    // Marketing idea submitted by departmentAdmin MUST be saved
    assert.equal(wsAfterDept.ideas.some((i) => i.id === 'idea-mkt-1'), true);

    // 2. Member (unassigned department) submits an idea AND attempts to alter departments
    const memberAttempt = structuredClone(afterDept.workspaces).map((ws) => {
      if (ws.id !== 'ws-bible-chat') return ws;
      return {
        ...ws,
        departments: ['Unauthorized'],
        ideas: [
          {
            id: 'idea-mem-1',
            text: 'Add offline verse bookmark sync for flights',
            author: member.name,
            department: 'Product & Tech',
            createdAt: 'Just now',
            status: 'pending',
            feasibilityScore: 8.5,
            aiReasoning: 'Useful member suggestion',
            tags: ['offline'],
          },
          ...ws.ideas,
        ],
      };
    });

    const afterMember = setSharedWorkspaces(memberAttempt, undefined, member);
    const wsAfterMember = afterMember.workspaces.find((w) => w.id === 'ws-bible-chat');
    assert.ok(wsAfterMember);
    assert.deepEqual(wsAfterMember.departments, bibleChat.departments);
    assert.equal(wsAfterMember.ideas.some((i) => i.id === 'idea-mem-1'), true);

    // 3. Admin has access over all departments (can add a new department + submit ideas)
    const adminUpdate = structuredClone(afterMember.workspaces).map((ws) => {
      if (ws.id !== 'ws-bible-chat') return ws;
      return {
        ...ws,
        departments: [...(ws.departments ?? []), 'Legal'],
      };
    });
    const afterAdmin = setSharedWorkspaces(adminUpdate, undefined, admin);
    const wsAfterAdmin = afterAdmin.workspaces.find((w) => w.id === 'ws-bible-chat');
    assert.ok(wsAfterAdmin?.departments?.includes('Legal'));

    // Restore original shared workspaces so test leaves repo state clean
    setSharedWorkspaces(originalWorkspaces, undefined, admin);
  } finally {
    cleanup();
  }
});
