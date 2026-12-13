import { useEffect, useState } from 'react';
import {
  AlertCircle,
  Ban,
  Check,
  Copy,
  Link2,
  Loader2,
  Plus,
  Ticket,
  Trash2,
  Users,
} from 'lucide-react';
import type { Account, Invitation, UserRole } from '../types';
import {
  createMemberInvitation,
  deleteAccountById,
  fetchAccountsAndInvitations,
  revokeMemberInvitation,
  updateAccountRole,
} from '../services/authClient';

interface AccountsTabProps {
  workspaceName: string;
  departments: string[];
  activeUser: Account;
  onActiveAccountUpdated?: (updated: Account) => void;
}

export function AccountsTab({
  workspaceName,
  departments,
  activeUser,
  onActiveAccountUpdated,
}: AccountsTabProps) {
  const isAdmin = activeUser.role === 'admin';
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [inviteEmail, setInviteEmail] = useState('');
  const [creatingInvite, setCreatingInvite] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [roleDrafts, setRoleDrafts] = useState<
    Record<string, { role: UserRole; department: string }>
  >({});
  const [savingAccountId, setSavingAccountId] = useState<string | null>(null);

  const loadData = async () => {
    if (!isAdmin) return;
    setLoading(true);
    setError('');
    try {
      const data = await fetchAccountsAndInvitations();
      setAccounts(data.accounts);
      setInvitations(data.invitations);
      const nextDrafts: Record<string, { role: UserRole; department: string }> = {};
      for (const acc of data.accounts) {
        nextDrafts[acc.id] = {
          role: acc.role,
          department: acc.department || departments[0] || 'Product & Tech',
        };
      }
      setRoleDrafts(nextDrafts);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nu s-au putut încărca conturile.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isAdmin) {
      void loadData();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAdmin]);

  if (!isAdmin) {
    return (
      <div className="rounded-2xl border border-[#EAEAE4] bg-[#F6F5EF] p-6 text-sm text-[#62625E]">
        Gestionarea conturilor și a invitațiilor este disponibilă exclusiv pentru <strong>Admin</strong>.
      </div>
    );
  }

  const admins = accounts.filter((u) => u.role === 'admin');
  const deptAdmins = accounts.filter((u) => u.role === 'departmentAdmin');
  const members = accounts.filter((u) => u.role === 'member');

  const handleCreateInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creatingInvite) return;
    setCreatingInvite(true);
    setError('');
    setNotice('');
    try {
      const created = await createMemberInvitation(inviteEmail);
      setInvitations((prev) => [created, ...prev]);
      setInviteEmail('');
      setNotice(`Invitație creată: ${created.code}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nu s-a putut crea invitația.');
    } finally {
      setCreatingInvite(false);
    }
  };

  const handleRevokeInvite = async (invitationId: string) => {
    setError('');
    setNotice('');
    try {
      const updated = await revokeMemberInvitation(invitationId);
      setInvitations((prev) => prev.map((inv) => (inv.id === updated.id ? updated : inv)));
      setNotice(`Invitația ${updated.code} a fost revocată.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nu s-a putut revoca invitația.');
    }
  };

  const handleSaveRole = async (acc: Account) => {
    const draft = roleDrafts[acc.id];
    if (!draft) return;
    setSavingAccountId(acc.id);
    setError('');
    setNotice('');
    try {
      const updated = await updateAccountRole(
        acc.id,
        draft.role,
        draft.role === 'departmentAdmin' ? draft.department : undefined
      );
      setAccounts((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
      if (updated.id === activeUser.id && onActiveAccountUpdated) {
        onActiveAccountUpdated(updated);
      }
      setNotice(`Rol actualizat pentru ${updated.name}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nu s-a putut actualiza rolul.');
    } finally {
      setSavingAccountId(null);
    }
  };

  const handleDelete = async (acc: Account) => {
    setError('');
    setNotice('');
    try {
      await deleteAccountById(acc.id);
      setAccounts((prev) => prev.filter((a) => a.id !== acc.id));
      setNotice(`Contul ${acc.name} a fost șters.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Nu s-a putut șterge contul.');
    }
  };

  const copyText = (id: string, text: string) => {
    void navigator.clipboard?.writeText(text);
    setCopiedId(id);
    window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1800);
  };

  const renderAccountCard = (acc: Account) => {
    const draft = roleDrafts[acc.id] ?? {
      role: acc.role,
      department: acc.department || departments[0] || 'Product & Tech',
    };
    const isSelf = acc.id === activeUser.id;
    const isDirty =
      draft.role !== acc.role ||
      (draft.role === 'departmentAdmin' && draft.department !== (acc.department ?? ''));
    const roleSubtitle =
      acc.role === 'admin'
        ? 'Admin General · Toate departamentele'
        : acc.role === 'departmentAdmin'
          ? `Admin Departament · ${acc.department}`
          : 'Membru';

    return (
      <div
        key={acc.id}
        className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#E7E6E0] bg-white p-3.5"
      >
        <div className="flex min-w-0 items-center gap-3">
          <span
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${
              acc.role === 'admin'
                ? 'bg-[#141414] text-white'
                : acc.role === 'departmentAdmin'
                  ? 'bg-[#EFECE3] text-[#141414]'
                  : 'bg-[#F4F3EE] text-[#52524E]'
            }`}
          >
            {acc.initials}
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="truncate text-[13.5px] font-semibold text-[#141414]">
                {acc.name}
              </span>
              {isSelf && (
                <span className="rounded bg-[#141414] px-1.5 py-0.5 text-[10px] font-semibold text-white">
                  Tu
                </span>
              )}
            </div>
            <div className="truncate text-[11.5px] text-[#7A7973]">
              {roleSubtitle} · {acc.email}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={draft.role}
            onChange={(e) =>
              setRoleDrafts((prev) => ({
                ...prev,
                [acc.id]: { ...draft, role: e.target.value as UserRole },
              }))
            }
            className="rounded-xl border border-[#DFDED7] bg-[#FAFAF7] px-2.5 py-1.5 text-xs font-medium text-[#141414] focus:border-[#141414] focus:outline-none"
          >
            <option value="admin">Admin General</option>
            <option value="departmentAdmin">Admin Departament</option>
            <option value="member">Membru</option>
          </select>

          {draft.role === 'departmentAdmin' && (
            <select
              value={draft.department}
              onChange={(e) =>
                setRoleDrafts((prev) => ({
                  ...prev,
                  [acc.id]: { ...draft, department: e.target.value },
                }))
              }
              className="rounded-xl border border-[#DFDED7] bg-[#FAFAF7] px-2.5 py-1.5 text-xs font-medium text-[#141414] focus:border-[#141414] focus:outline-none"
            >
              {departments.map((d) => (
                <option key={d} value={d}>
                  {d}
                </option>
              ))}
            </select>
          )}

          {isDirty && (
            <button
              type="button"
              disabled={savingAccountId === acc.id}
              onClick={() => void handleSaveRole(acc)}
              className="rounded-xl bg-[#141414] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-[#2A2A2A] disabled:opacity-60"
            >
              {savingAccountId === acc.id ? 'Se salvează…' : 'Salvează'}
            </button>
          )}

          {!isSelf && (
            <button
              type="button"
              onClick={() => void handleDelete(acc)}
              aria-label={`Șterge ${acc.name}`}
              className="rounded-xl p-1.5 text-[#8A8983] transition hover:bg-red-50 hover:text-red-700"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Users className="h-4 w-4 text-[#141414]" />
            <h1 className="text-[17px] font-semibold tracking-[-0.02em] text-[#141414]">
              Gestionare Conturi &amp; Invitații
            </h1>
          </div>
          <p className="mt-0.5 text-xs text-[#62625E]">
            Workspace activ: <strong>{workspaceName}</strong> · {admins.length} Admin General · {deptAdmins.length} Admin Departament · {members.length} Membri
          </p>
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {notice && (
        <div className="rounded-xl border border-[#DFDED7] bg-[#F6F5EF] px-3.5 py-2.5 text-xs font-medium text-[#141414]">
          {notice}
        </div>
      )}

      {/* Invite Generator */}
      <section className="rounded-2xl border border-[#E7E6E0] bg-[#F6F5EF] p-5">
        <div className="flex items-center gap-2">
          <Ticket className="h-4 w-4 text-[#141414]" />
          <h2 className="text-xs font-semibold uppercase tracking-wider text-[#141414]">
            Generează invitație pentru Membru nou
          </h2>
        </div>
        <p className="mt-1 text-xs text-[#62625E]">
          Membrii noi își pot crea cont doar cu un cod de invitație valid (atât pe desktop, cât și în Boundle GO).
        </p>

        <form onSubmit={handleCreateInvite} className="mt-3.5 flex flex-col gap-2.5 sm:flex-row">
          <input
            type="email"
            value={inviteEmail}
            onChange={(e) => setInviteEmail(e.target.value)}
            placeholder="Email opțional (blochează codul pe acest email)"
            className="flex-1 rounded-xl border border-[#DFDED7] bg-white px-3.5 py-2 text-xs text-[#141414] placeholder-[#8A8983] focus:border-[#141414] focus:outline-none"
          />
          <button
            type="submit"
            disabled={creatingInvite}
            className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-[#141414] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#2A2A2A] disabled:opacity-60"
          >
            {creatingInvite ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
            Generează cod
          </button>
        </form>

        {invitations.length > 0 && (
          <div className="mt-4 space-y-2">
            {invitations.map((inv) => {
              const inviteUrl = `${window.location.origin}/?invite=${encodeURIComponent(inv.code)}`;
              return (
                <div
                  key={inv.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E7E6E0] bg-white px-3.5 py-2.5 text-xs"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <code className="rounded bg-[#F4F3EE] px-2 py-0.5 font-mono font-semibold text-[#141414]">
                      {inv.code}
                    </code>
                    <span className="rounded-full border border-[#E2E1DA] bg-[#FAFAF7] px-2 py-0.5 text-[10.5px] font-semibold text-[#52524E]">
                      {inv.status}
                    </span>
                    {inv.email && <span className="text-[#7A7973]">({inv.email})</span>}
                  </div>
                  {inv.status === 'pending' && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => copyText(`code-${inv.id}`, inv.code)}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#DFDED7] bg-white px-2 py-1 text-[11px] font-medium text-[#141414] hover:border-[#141414]"
                      >
                        {copiedId === `code-${inv.id}` ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                        Cod
                      </button>
                      <button
                        type="button"
                        onClick={() => copyText(`link-${inv.id}`, inviteUrl)}
                        className="inline-flex items-center gap-1 rounded-lg border border-[#DFDED7] bg-white px-2 py-1 text-[11px] font-medium text-[#141414] hover:border-[#141414]"
                      >
                        {copiedId === `link-${inv.id}` ? <Check className="h-3 w-3" /> : <Link2 className="h-3 w-3" />}
                        Link
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleRevokeInvite(inv.id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2 py-1 text-[11px] font-medium text-red-800 hover:bg-red-100"
                      >
                        <Ban className="h-3 w-3" />
                        Revocă
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Accounts Lists */}
      {loading ? (
        <div className="flex items-center gap-2 text-xs text-[#62625E]">
          <Loader2 className="h-4 w-4 animate-spin" />
          Se încarcă conturile…
        </div>
      ) : (
        <div className="space-y-5">
          <div className="space-y-2">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#8A8983]">
              Admin General ({admins.length})
            </h3>
            <div className="space-y-2">{admins.map(renderAccountCard)}</div>
          </div>

          <div className="space-y-2">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#8A8983]">
              Admin Departament ({deptAdmins.length})
            </h3>
            <div className="space-y-2">
              {deptAdmins.length > 0 ? (
                deptAdmins.map(renderAccountCard)
              ) : (
                <p className="text-xs text-[#8A8983]">Niciun admin departament încă.</p>
              )}
            </div>
          </div>

          <div className="space-y-2">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-[#8A8983]">
              Membri ({members.length})
            </h3>
            <div className="space-y-2">
              {members.length > 0 ? (
                members.map(renderAccountCard)
              ) : (
                <p className="text-xs text-[#8A8983]">Niciun membru încă.</p>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
