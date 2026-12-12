import { useEffect, useState } from 'react';
import {
  X,
  Plus,
  Trash2,
  Layers,
  Building2,
  ShieldCheck,
  CheckCircle2,
  Loader2,
  Users,
  Crown,
  Copy,
  Check,
  Ticket,
  Link2,
  Ban,
  AlertCircle,
} from 'lucide-react';
import type {
  Account,
  Invitation,
  PublishPolicy,
  UserRole,
  Workspace,
  WorkspaceCanvasGateConfig,
} from '../types';
import {
  createMemberInvitation,
  deleteAccountById,
  fetchAccountsAndInvitations,
  revokeMemberInvitation,
  updateAccountRole,
} from '../services/authClient';
import {
  DEFAULT_CANVAS_FILE,
  defaultCanvasForWorkspace,
  fetchAvailableCanvases,
  getPublishPolicy,
  validateWorkspaceCanvas,
  type CanvasValidationResult,
} from '../services/ideaMonitor';

interface EditStackDrawerProps {
  isOpen: boolean;
  workspace: Workspace;
  isSuperAdmin: boolean;
  onClose: () => void;
  onSaveProfile: (
    newStack: string[],
    canvasGate: WorkspaceCanvasGateConfig,
    departments: string[]
  ) => void;
  onClearWorkspaceMemory: () => void;
}

export function EditStackDrawer({
  isOpen,
  workspace,
  isSuperAdmin,
  onClose,
  onSaveProfile,
  onClearWorkspaceMemory,
}: EditStackDrawerProps) {
  const [stack, setStack] = useState<string[]>(workspace.techStack);
  const [newTech, setNewTech] = useState('');
  const [departments, setDepartments] = useState<string[]>(
    workspace.departments?.length
      ? workspace.departments
      : ['Product & Tech', 'Marketing', 'Producție & Ops', 'Financiar']
  );
  const [newDept, setNewDept] = useState('');
  const [canvasFile, setCanvasFile] = useState<string>(() =>
    defaultCanvasForWorkspace(workspace)
  );
  const [publishPolicy, setPublishPolicy] = useState<PublishPolicy>(() =>
    getPublishPolicy(workspace)
  );
  const [availableCanvases, setAvailableCanvases] = useState<string[]>([
    defaultCanvasForWorkspace(workspace),
  ]);
  const [validating, setValidating] = useState(false);
  const [validation, setValidation] = useState<CanvasValidationResult | null>(null);
  const [validationError, setValidationError] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    fetchAvailableCanvases().then((list) => {
      setAvailableCanvases(list.includes(canvasFile) ? list : [canvasFile, ...list]);
    });
  }, [isOpen, canvasFile]);

  if (!isOpen) return null;

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newTech.trim();
    if (!trimmed || stack.includes(trimmed)) return;
    setStack([...stack, trimmed]);
    setNewTech('');
  };

  const handleAddDept = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newDept.trim();
    if (!trimmed || departments.includes(trimmed)) return;
    setDepartments([...departments, trimmed]);
    setNewDept('');
  };

  const handleValidate = async () => {
    setValidating(true);
    setValidationError('');
    try {
      const res = await validateWorkspaceCanvas(canvasFile);
      setValidation(res);
    } catch (err) {
      setValidation(null);
      setValidationError(err instanceof Error ? err.message : 'Validation failed.');
    } finally {
      setValidating(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/25 backdrop-blur-[2px]">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Workspace Stack and CanvasGate Policy"
        className="flex h-full w-full max-w-md flex-col border-l border-[#E7E6E0] bg-white p-6 shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-[#EAEAE4] pb-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#F6F5EF] text-[#141414]">
              <Layers className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-base font-semibold text-[#141414]">
                Stack &amp; CanvasGate Profile
              </h2>
              <p className="text-xs text-[#7A7973]">{workspace.name}</p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close drawer"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[#62625E] transition hover:bg-[#F4F3EE] hover:text-[#141414]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="mt-4 flex-1 space-y-5 overflow-y-auto pr-0.5">
          {/* CanvasGate Custom Workflow per Workspace */}
          <section className="rounded-xl border border-[#E7E6E0] bg-[#F6F5EF] p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-[#141414]" />
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[#4A4A46]">
                  CanvasGate Workflow
                </h3>
              </div>
              <button
                type="button"
                disabled={validating}
                onClick={handleValidate}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#DFDED7] bg-white px-2.5 py-1 text-[11.5px] font-semibold text-[#141414] transition hover:border-[#141414] disabled:opacity-60"
              >
                {validating && <Loader2 className="h-3 w-3 animate-spin" />}
                Validate
              </button>
            </div>

            <label className="block text-xs font-medium text-[#4A4A46]">
              Workflow file (.canvas)
              <select
                value={canvasFile}
                onChange={(e) => {
                  setCanvasFile(e.target.value);
                  setValidation(null);
                  setValidationError('');
                }}
                className="mt-1 block w-full rounded-xl border border-[#DFDED7] bg-white px-3 py-2 font-mono text-xs text-[#141414] focus:border-[#141414] focus:outline-none"
              >
                {availableCanvases.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
            </label>

            <div className="space-y-1.5">
              <span className="block text-xs font-medium text-[#4A4A46]">
                Automation &amp; Publishing Policy
              </span>
              {(
                [
                  [
                    'auto_draft',
                    'Auto Draft (Review before feed)',
                    'Creează automat Draft Bundle; Admin dă Post to Feed, Edit, Wait sau Remove.',
                  ],
                  [
                    'auto_public',
                    'Auto Public (Full Automation)',
                    'Când AI detectează un bundle nou, îl publică automat direct pe feed-ul public.',
                  ],
                  [
                    'gate_enforced',
                    'CanvasGate Strict Enforcement',
                    'Blochează mutațiile la needs_input până când Admin confirmă faptele în Monitor.',
                  ],
                ] as const
              ).map(([value, title, desc]) => (
                <label
                  key={value}
                  className={`flex cursor-pointer items-start gap-2.5 rounded-xl border p-2.5 transition ${
                    publishPolicy === value
                      ? 'border-[#141414] bg-white'
                      : 'border-[#E7E6E0] bg-white/70 hover:bg-white'
                  }`}
                >
                  <input
                    type="radio"
                    name="publishPolicy"
                    value={value}
                    checked={publishPolicy === value}
                    onChange={() => setPublishPolicy(value)}
                    className="mt-0.5 h-4 w-4 accent-[#141414]"
                  />
                  <span className="text-xs leading-snug text-[#4A4A46]">
                    <strong className="block text-[#141414]">{title}</strong>
                    {desc}
                  </span>
                </label>
              ))}
            </div>

            {validation && (
              <div className="flex items-center gap-2 rounded-lg border border-[#C7E6D1] bg-[#EDF7F0] px-3 py-2 text-[11.5px] text-[#166534]">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                <span>
                  Valid DAG · {validation.nodeCount} nodes · {validation.gateCount} gates ·
                  hash <code>{validation.policyHash}</code>
                </span>
              </div>
            )}
            {validationError && (
              <p className="rounded-lg border border-[#F5C7C7] bg-[#FEF0F0] px-3 py-2 text-[11.5px] text-[#991B1B]">
                {validationError}
              </p>
            )}
          </section>

          {/* Company Departments (Super Admin Only!) */}
          <section>
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-[#4A4A46]">
                Company Departments
              </h3>
              <span className="rounded-md bg-[#F4F3EE] px-2 py-0.5 text-[10.5px] font-semibold text-[#52524E]">
                Super Admin only
              </span>
            </div>
            {isSuperAdmin ? (
              <>
                <p className="mt-1 text-xs leading-relaxed text-[#62625E]">
                  Doar Super Admin poate adăuga sau șterge departamente (Marketing, Producție,
                  Financiar, HR etc.).
                </p>
                <form onSubmit={handleAddDept} className="mt-3 flex gap-2">
                  <input
                    type="text"
                    value={newDept}
                    onChange={(e) => setNewDept(e.target.value)}
                    placeholder="ex. Legal, HR, Logistica..."
                    className="flex-1 rounded-xl border border-[#DFDED7] bg-[#FAFAF7] px-3 py-2 text-sm text-[#141414] placeholder-[#8A8983] focus:border-[#141414] focus:bg-white focus:outline-none"
                  />
                  <button
                    type="submit"
                    className="flex items-center gap-1 rounded-xl bg-[#141414] px-3.5 py-2 text-sm font-medium text-white transition hover:bg-[#2A2A2A]"
                  >
                    <Plus className="h-4 w-4" />
                    Add
                  </button>
                </form>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {departments.map((dept) => (
                    <span
                      key={dept}
                      className="inline-flex items-center gap-1.5 rounded-full border border-[#E2E1DA] bg-[#FAFAF7] px-3 py-1 text-xs font-medium text-[#141414]"
                    >
                      {dept}
                      {departments.length > 1 && (
                        <button
                          type="button"
                          aria-label={`Remove ${dept}`}
                          onClick={() => setDepartments(departments.filter((d) => d !== dept))}
                          className="text-[#8A8983] hover:text-red-700"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      )}
                    </span>
                  ))}
                </div>
              </>
            ) : (
              <p className="mt-1.5 rounded-xl border border-[#EAEAE4] bg-[#FAFAF7] px-3 py-2.5 text-xs text-[#62625E]">
                Departamentele ({departments.join(', ')}) pot fi modificate doar de{' '}
                <strong className="text-[#141414]">Super Admin</strong>.
              </p>
            )}
          </section>

          {/* Tech Stack */}
          <section>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-[#4A4A46]">
              Tech Stack Context
            </h3>
            <p className="mt-1 text-xs leading-relaxed text-[#62625E]">
              Sent to Gemma 4 to score idea feasibility and detect architecture overlap.
            </p>

            <form onSubmit={handleAdd} className="mt-3 flex gap-2">
              <input
                type="text"
                value={newTech}
                onChange={(e) => setNewTech(e.target.value)}
                placeholder="e.g. Redis, GraphQL, Stripe..."
                className="flex-1 rounded-xl border border-[#DFDED7] bg-[#FAFAF7] px-3 py-2 text-sm text-[#141414] placeholder-[#8A8983] focus:border-[#141414] focus:bg-white focus:outline-none"
              />
              <button
                type="submit"
                className="flex items-center gap-1 rounded-xl bg-[#141414] px-3.5 py-2 text-sm font-medium text-white transition hover:bg-[#2A2A2A]"
              >
                <Plus className="h-4 w-4" />
                Add
              </button>
            </form>

            <div className="mt-3 space-y-2">
              {stack.map((tech) => (
                <div
                  key={tech}
                  className="flex items-center justify-between rounded-xl border border-[#EAEAE4] bg-[#FAFAF7] px-3.5 py-2.5"
                >
                  <span className="font-mono text-xs text-[#141414]">{tech}</span>
                  <button
                    type="button"
                    aria-label={`Remove ${tech}`}
                    onClick={() => setStack(stack.filter((t) => t !== tech))}
                    className="rounded-md p-1 text-[#8A8983] transition hover:bg-[#EFECE4] hover:text-red-700"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </section>
        </div>

        <div className="mt-5 flex items-center justify-between gap-2 border-t border-[#EAEAE4] pt-4">
          {isSuperAdmin ? (
            <button
              type="button"
              onClick={() => {
                onClearWorkspaceMemory();
                onClose();
              }}
              className="rounded-xl border border-[#F5C7C7] bg-[#FEF0F0] px-3 py-2 text-xs font-semibold text-[#991B1B] transition hover:bg-[#FCE3E3]"
            >
              Clear Memory
            </button>
          ) : (
            <span className="text-[11px] text-[#8A8983]">Dept Admin (read-only)</span>
          )}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-[#E2E1DA] bg-white px-4 py-2 text-sm font-medium text-[#52524E] transition hover:bg-[#F6F5EF]"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={stack.length === 0}
              onClick={() => {
                onSaveProfile(
                  stack,
                  {
                    canvasFile,
                    enforceGate: publishPolicy === 'gate_enforced',
                    publishPolicy,
                  },
                  departments
                );
                onClose();
              }}
              className="rounded-xl bg-[#141414] px-4 py-2 text-sm font-medium text-white transition hover:bg-[#2A2A2A] disabled:opacity-50"
            >
              Save Profile
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

interface NewWorkspaceModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCreate: (workspace: Workspace) => void;
}

export function NewWorkspaceModal({ isOpen, onClose, onCreate }: NewWorkspaceModalProps) {
  const [name, setName] = useState('');
  const [tagline, setTagline] = useState('');
  const [domain, setDomain] = useState('');
  const [stackInput, setStackInput] = useState('React, Node.js, PostgreSQL, Stripe');
  const [canvasFile, setCanvasFile] = useState(DEFAULT_CANVAS_FILE);
  const [availableCanvases, setAvailableCanvases] = useState<string[]>([DEFAULT_CANVAS_FILE]);

  useEffect(() => {
    if (!isOpen) return;
    fetchAvailableCanvases().then(setAvailableCanvases);
  }, [isOpen]);

  if (!isOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !domain.trim()) return;
    const techStack = stackInput
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    const newWs: Workspace = {
      id: `ws-${Date.now()}`,
      name: name.trim(),
      tagline: tagline.trim() || 'Product Workspace',
      domain: domain.trim(),
      accentColor: 'emerald',
      departments: ['Product & Tech', 'Marketing', 'Producție & Ops', 'Financiar', 'HR & Legal'],
      techStack: techStack.length > 0 ? techStack : ['React', 'Node.js', 'PostgreSQL'],
      canvasGate: {
        canvasFile,
        enforceGate: false,
      },
      ideas: [],
      bundles: [],
    };
    onCreate(newWs);
    setName('');
    setTagline('');
    setDomain('');
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/25 p-4 backdrop-blur-[2px]">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="New Company Workspace"
        className="w-full max-w-lg rounded-2xl border border-[#E7E6E0] bg-white p-6 shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-[#EAEAE4] pb-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#F6F5EF] text-[#141414]">
              <Building2 className="h-4 w-4" />
            </div>
            <h2 className="text-base font-semibold text-[#141414]">New Company Workspace</h2>
          </div>
          <button
            type="button"
            aria-label="Close modal"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[#62625E] transition hover:bg-[#F4F3EE] hover:text-[#141414]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-[#4A4A46]">
              Company / Product Name *
            </label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. CrowdOS"
              className="w-full rounded-xl border border-[#DFDED7] bg-[#FAFAF7] px-3 py-2 text-sm text-[#141414] placeholder-[#8A8983] focus:border-[#141414] focus:bg-white focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#4A4A46]">
                Category / Tagline
              </label>
              <input
                type="text"
                value={tagline}
                onChange={(e) => setTagline(e.target.value)}
                placeholder="e.g. B2B SaaS"
                className="w-full rounded-xl border border-[#DFDED7] bg-[#FAFAF7] px-3 py-2 text-sm text-[#141414] placeholder-[#8A8983] focus:border-[#141414] focus:bg-white focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1.5 block text-xs font-medium text-[#4A4A46]">
                Product Domain *
              </label>
              <input
                type="text"
                required
                value={domain}
                onChange={(e) => setDomain(e.target.value)}
                placeholder="e.g. Event Operations Platform"
                className="w-full rounded-xl border border-[#DFDED7] bg-[#FAFAF7] px-3 py-2 text-sm text-[#141414] placeholder-[#8A8983] focus:border-[#141414] focus:bg-white focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-[#4A4A46]">
              CanvasGate Workflow (.canvas)
            </label>
            <select
              value={canvasFile}
              onChange={(e) => setCanvasFile(e.target.value)}
              className="w-full rounded-xl border border-[#DFDED7] bg-[#FAFAF7] px-3 py-2 font-mono text-xs text-[#141414] focus:border-[#141414] focus:bg-white focus:outline-none"
            >
              {availableCanvases.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-medium text-[#4A4A46]">
              Existing Tech Stack (comma-separated)
            </label>
            <textarea
              rows={2}
              value={stackInput}
              onChange={(e) => setStackInput(e.target.value)}
              className="w-full rounded-xl border border-[#DFDED7] bg-[#FAFAF7] px-3 py-2 font-mono text-xs text-[#141414] placeholder-[#8A8983] focus:border-[#141414] focus:bg-white focus:outline-none"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-[#E2E1DA] bg-white px-4 py-2 text-sm font-medium text-[#52524E] transition hover:bg-[#F6F5EF]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-xl bg-[#141414] px-4 py-2 text-sm font-medium text-white transition hover:bg-[#2A2A2A]"
            >
              Create Workspace
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

interface ManageUsersModalProps {
  isOpen: boolean;
  workspaceName: string;
  departments: string[];
  activeUser: Account;
  onClose: () => void;
  onActiveAccountUpdated?: (updated: Account) => void;
}

export function ManageUsersModal({
  isOpen,
  workspaceName,
  departments,
  activeUser,
  onClose,
  onActiveAccountUpdated,
}: ManageUsersModalProps) {
  const isAdmin = activeUser.role === 'admin';
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Invite form
  const [inviteEmail, setInviteEmail] = useState('');
  const [creatingInvite, setCreatingInvite] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Per-account role editing drafts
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
      setError(err instanceof Error ? err.message : 'Failed to load accounts.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isOpen && isAdmin) {
      void loadData();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, isAdmin]);

  if (!isOpen) return null;

  const admins = accounts.filter((u) => u.role === 'admin');
  const deptAdmins = accounts.filter((u) => u.role === 'departmentAdmin');
  const members = accounts.filter((u) => u.role === 'member');

  const handleCreateInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAdmin || creatingInvite) return;
    setCreatingInvite(true);
    setError('');
    setNotice('');
    try {
      const created = await createMemberInvitation(inviteEmail);
      setInvitations((prev) => [created, ...prev]);
      setInviteEmail('');
      setNotice(`Member invitation created: ${created.code}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create invitation.');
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
      setNotice(`Invitation ${updated.code} revoked.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to revoke invitation.');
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
      const roleDesc =
        updated.role === 'admin'
          ? 'Admin (all departments)'
          : updated.role === 'departmentAdmin'
            ? `Department Admin (${updated.department})`
            : 'Member (no department required)';
      setNotice(`Updated ${updated.name} → ${roleDesc}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update role.');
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
      setNotice(`Deleted account ${acc.name}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete account.');
    }
  };

  const copyText = (key: string, text: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedId(key);
    window.setTimeout(() => setCopiedId((prev) => (prev === key ? null : prev)), 1800);
  };

  const allDeptOptions = Array.from(
    new Set([
      ...departments,
      ...accounts
        .map((a) => a.department)
        .filter((d): d is string => Boolean(d)),
    ])
  );

  const renderAccountRow = (acc: Account) => {
    const draft = roleDrafts[acc.id] ?? {
      role: acc.role,
      department: acc.department || allDeptOptions[0] || 'Product & Tech',
    };
    const isSelf = acc.id === activeUser.id;
    const isDirty =
      draft.role !== acc.role ||
      (draft.role === 'departmentAdmin' && draft.department !== acc.department);

    const roleSubtitle =
      acc.role === 'admin'
        ? 'Admin · All departments'
        : acc.role === 'departmentAdmin'
          ? `Department Admin · ${acc.department}`
          : 'Member · Unassigned department';

    return (
      <div
        key={acc.id}
        className={`flex flex-col gap-3 rounded-xl border px-3.5 py-3 transition sm:flex-row sm:items-center sm:justify-between ${
          isSelf ? 'border-[#141414] bg-[#F6F5EF]' : 'border-[#E7E6E0] bg-white'
        }`}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold ${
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
              <span className="truncate text-[13px] font-semibold text-[#141414]">
                {acc.name}
              </span>
              {acc.role === 'admin' && (
                <Crown className="h-3.5 w-3.5 shrink-0 text-amber-600" />
              )}
              {isSelf && (
                <span className="rounded bg-[#141414] px-1.5 py-0.5 text-[10px] font-semibold text-white">
                  You
                </span>
              )}
            </div>
            <div className="truncate text-[11px] text-[#7A7973]">
              {roleSubtitle} · {acc.email}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <select
            aria-label={`Role for ${acc.name}`}
            value={draft.role}
            onChange={(e) => {
              const nextRole = e.target.value as UserRole;
              setRoleDrafts((prev) => ({
                ...prev,
                [acc.id]: {
                  role: nextRole,
                  department:
                    prev[acc.id]?.department ||
                    acc.department ||
                    allDeptOptions[0] ||
                    'Product & Tech',
                },
              }));
            }}
            className="rounded-lg border border-[#DFDED7] bg-white px-2 py-1 text-xs font-medium text-[#141414] focus:border-[#141414] focus:outline-none"
          >
            <option value="admin">Admin (All depts)</option>
            <option value="departmentAdmin">Department Admin</option>
            <option value="member">Member (No dept)</option>
          </select>

          {draft.role === 'departmentAdmin' && (
            <select
              aria-label={`Department for ${acc.name}`}
              value={draft.department}
              onChange={(e) =>
                setRoleDrafts((prev) => ({
                  ...prev,
                  [acc.id]: {
                    role: 'departmentAdmin',
                    department: e.target.value,
                  },
                }))
              }
              className="rounded-lg border border-[#DFDED7] bg-white px-2 py-1 text-xs font-medium text-[#141414] focus:border-[#141414] focus:outline-none"
            >
              {allDeptOptions.map((dept) => (
                <option key={dept} value={dept}>
                  {dept}
                </option>
              ))}
            </select>
          )}

          {isDirty && (
            <button
              type="button"
              disabled={savingAccountId === acc.id}
              onClick={() => handleSaveRole(acc)}
              className="inline-flex items-center gap-1 rounded-lg bg-[#141414] px-2.5 py-1 text-[11.5px] font-semibold text-white transition hover:bg-[#2A2A2A] disabled:opacity-50"
            >
              {savingAccountId === acc.id ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                'Save'
              )}
            </button>
          )}

          {!isSelf && (
            <button
              type="button"
              onClick={() => handleDelete(acc)}
              aria-label={`Delete ${acc.name}`}
              className="rounded-lg p-1.5 text-[#8A8983] transition hover:bg-red-50 hover:text-red-700"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4 backdrop-blur-[2px]">
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Accounts and Invitations"
        className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-[#E7E6E0] bg-white shadow-xl"
      >
        <div className="flex items-center justify-between border-b border-[#EAEAE4] px-6 py-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#F4F3EE] text-[#141414]">
              <Users className="h-4 w-4" />
            </span>
            <div>
              <h2 className="text-[15px] font-semibold text-[#141414]">
                Accounts, Department Admins &amp; Invitations · {workspaceName}
              </h2>
              <p className="text-xs text-[#7A7973]">
                {admins.length} Admin · {deptAdmins.length} Department Admins · {members.length} Members
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="rounded-lg p-1.5 text-[#62625E] hover:bg-[#F3F2EC] hover:text-[#141414]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto px-6 py-5">
          {!isAdmin ? (
            <div className="rounded-xl border border-[#F5C7C7] bg-[#FEF0F0] p-4 text-xs text-[#991B1B]">
              Only an <strong>Admin</strong> can invite members and decide who is a Department Admin.
            </div>
          ) : (
            <>
              {error && (
                <div className="flex items-center gap-2 rounded-xl border border-[#F5C7C7] bg-[#FEF0F0] px-3.5 py-2.5 text-xs text-[#991B1B]">
                  <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                  <span>{error}</span>
                </div>
              )}
              {notice && (
                <div className="flex items-center gap-2 rounded-xl border border-[#C7E6D1] bg-[#EDF7F0] px-3.5 py-2.5 text-xs text-[#166534]">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  <span>{notice}</span>
                </div>
              )}

              {/* Invitation-Only Member Signup Section */}
              <section className="rounded-2xl border border-[#E7E6E0] bg-[#F6F5EF] p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Ticket className="h-4 w-4 text-[#141414]" />
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-[#141414]">
                      Invite New Member (Invitation-Only Signup)
                    </h3>
                  </div>
                  <span className="rounded-full border border-[#DFDED7] bg-white px-2.5 py-0.5 text-[10.5px] font-semibold text-[#52524E]">
                    No department required
                  </span>
                </div>
                <p className="text-xs text-[#62625E]">
                  Members can only sign up using an invitation code or link generated here. After they sign up, you can keep them as a Member or appoint them as a Department Admin for one department below.
                </p>

                <form onSubmit={handleCreateInvite} className="flex flex-col gap-2 sm:flex-row">
                  <input
                    type="email"
                    value={inviteEmail}
                    onChange={(e) => setInviteEmail(e.target.value)}
                    placeholder="Optional: lock invitation to email (e.g. elena@company.io)"
                    className="flex-1 rounded-xl border border-[#DFDED7] bg-white px-3 py-2 text-xs text-[#141414] placeholder-[#8A8983] focus:border-[#141414] focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={creatingInvite}
                    className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-[#141414] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#2A2A2A] disabled:opacity-60"
                  >
                    {creatingInvite ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Plus className="h-3.5 w-3.5" />
                    )}
                    Generate Invitation
                  </button>
                </form>

                {invitations.length > 0 && (
                  <div className="space-y-1.5 pt-1">
                    {invitations.map((inv) => {
                      const inviteUrl = `${window.location.origin}/?invite=${encodeURIComponent(inv.code)}`;
                      const isPending = inv.status === 'pending';
                      return (
                        <div
                          key={inv.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E7E6E0] bg-white px-3 py-2 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <code className="font-mono font-semibold text-[#141414]">
                                {inv.code}
                              </code>
                              <span
                                className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                                  inv.status === 'pending'
                                    ? 'bg-[#FEF7E6] text-[#92400E]'
                                    : inv.status === 'accepted'
                                      ? 'bg-[#EDF7F0] text-[#166534]'
                                      : 'bg-[#FEF0F0] text-[#991B1B]'
                                }`}
                              >
                                {inv.status}
                              </span>
                            </div>
                            <div className="mt-0.5 text-[11px] text-[#7A7973]">
                              {inv.email ? `For ${inv.email}` : 'Any email'}
                              {inv.usedByEmail ? ` · Accepted by ${inv.usedByEmail}` : ''}
                            </div>
                          </div>

                          {isPending && (
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => copyText(`code-${inv.id}`, inv.code)}
                                className="inline-flex items-center gap-1 rounded-lg border border-[#DFDED7] bg-[#FAFAF7] px-2 py-1 text-[11px] font-medium text-[#141414] hover:border-[#141414]"
                              >
                                {copiedId === `code-${inv.id}` ? (
                                  <Check className="h-3 w-3 text-[#166534]" />
                                ) : (
                                  <Copy className="h-3 w-3" />
                                )}
                                Code
                              </button>
                              <button
                                type="button"
                                onClick={() => copyText(`link-${inv.id}`, inviteUrl)}
                                className="inline-flex items-center gap-1 rounded-lg border border-[#DFDED7] bg-[#FAFAF7] px-2 py-1 text-[11px] font-medium text-[#141414] hover:border-[#141414]"
                              >
                                {copiedId === `link-${inv.id}` ? (
                                  <Check className="h-3 w-3 text-[#166534]" />
                                ) : (
                                  <Link2 className="h-3 w-3" />
                                )}
                                Link
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRevokeInvite(inv.id)}
                                title="Revoke invitation"
                                className="inline-flex items-center gap-1 rounded-lg border border-[#F5C7C7] bg-[#FEF0F0] px-2 py-1 text-[11px] font-medium text-[#991B1B] hover:bg-[#FCE3E3]"
                              >
                                <Ban className="h-3 w-3" />
                                Revoke
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>

              {/* Accounts & Department Admin Role Assignment */}
              {loading ? (
                <div className="flex items-center justify-center py-8 text-xs text-[#7A7973]">
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Loading accounts…
                </div>
              ) : (
                <div className="space-y-4">
                  <div className="space-y-2">
                    <h4 className="text-[11px] font-semibold uppercase tracking-wider text-[#8A8983]">
                      Admins · All Departments ({admins.length})
                    </h4>
                    <div className="space-y-2">{admins.map(renderAccountRow)}</div>
                  </div>

                  <div className="space-y-2">
                    <h4 className="text-[11px] font-semibold uppercase tracking-wider text-[#8A8983]">
                      Department Admins · Single Department ({deptAdmins.length})
                    </h4>
                    {deptAdmins.length === 0 ? (
                      <p className="rounded-xl border border-dashed border-[#DFDED7] px-3.5 py-3 text-xs text-[#7A7973]">
                        No department admins assigned yet. Promote any member below to Department Admin and choose their department.
                      </p>
                    ) : (
                      <div className="space-y-2">{deptAdmins.map(renderAccountRow)}</div>
                    )}
                  </div>

                  <div className="space-y-2">
                    <h4 className="text-[11px] font-semibold uppercase tracking-wider text-[#8A8983]">
                      Members · No Department Required ({members.length})
                    </h4>
                    {members.length === 0 ? (
                      <p className="rounded-xl border border-dashed border-[#DFDED7] px-3.5 py-3 text-xs text-[#7A7973]">
                        No members yet. Generate an invitation above to invite team members.
                      </p>
                    ) : (
                      <div className="space-y-2">{members.map(renderAccountRow)}</div>
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
