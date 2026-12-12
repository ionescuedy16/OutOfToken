import {
  LayoutGrid,
  Activity,
  Cpu,
  Users,
  ClipboardCheck,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  X,
  Zap,
  Sparkles,
  Radio,
  Folder,
} from 'lucide-react';
import type { AdminRole, AIMode, DemoUser, Workspace } from '../types';

export type ViewMode = 'user' | 'admin';
export type AdminTab = 'studio' | 'blueprint' | 'tests' | 'monitor';

interface SidebarProps {
  workspaces: Workspace[];
  activeWorkspace: Workspace;
  viewMode: ViewMode;
  adminTab: AdminTab;
  adminRole: AdminRole;
  users: DemoUser[];
  activeUser: DemoUser;
  aiMode: AIMode;
  aiProviderLabel: string;
  monitorRunCount: number;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onSelectWorkspace: (id: string) => void;
  onSelectUser: (user: DemoUser) => void;
  onOpenManageUsers: () => void;
  onNavigate: (mode: ViewMode, tab?: AdminTab) => void;
  onOpenNewWorkspace: () => void;
  onOpenEditStack: () => void;
  onResetDemo: () => void;
}

function WorkspaceIcon({ id }: { id: string }) {
  if (id === 'ws-canvasgate') return <Zap className="h-4 w-4 shrink-0" strokeWidth={1.7} />;
  if (id === 'ws-bible-chat') return <Sparkles className="h-4 w-4 shrink-0" strokeWidth={1.7} />;
  if (id === 'ws-beach-please') return <Radio className="h-4 w-4 shrink-0" strokeWidth={1.7} />;
  return <Folder className="h-4 w-4 shrink-0" strokeWidth={1.7} />;
}

export function Sidebar({
  workspaces,
  activeWorkspace,
  viewMode,
  adminTab,
  adminRole,
  users,
  activeUser,
  aiMode,
  aiProviderLabel,
  monitorRunCount,
  mobileOpen,
  onCloseMobile,
  onSelectWorkspace,
  onSelectUser,
  onOpenManageUsers,
  onNavigate,
  onOpenNewWorkspace,
  onOpenEditStack,
  onResetDemo,
}: SidebarProps) {
  const isSuperAdmin = adminRole.kind === 'super_admin' && activeUser.role === 'super_admin';
  const superAdmins = users.filter((u) => u.role === 'super_admin');
  const deptAdmins = users.filter((u) => u.role === 'dept_admin');
  const members = users.filter((u) => u.role === 'member');
  const publicBundleCount = activeWorkspace.bundles.filter((b) => b.isPublic).length;

  const navItems: Array<{
    key: string;
    label: string;
    icon: typeof LayoutGrid;
    active: boolean;
    badge?: string | number;
    onClick: () => void;
  }> = [
    {
      key: 'studio',
      label: 'Idea Studio',
      icon: LayoutGrid,
      active: viewMode === 'admin' && adminTab === 'studio',
      badge: activeWorkspace.ideas.length || undefined,
      onClick: () => {
        onNavigate('admin', 'studio');
        onCloseMobile();
      },
    },
    {
      key: 'monitor',
      label: 'Monitor',
      icon: Activity,
      active: viewMode === 'admin' && adminTab === 'monitor',
      badge: monitorRunCount > 0 ? monitorRunCount : undefined,
      onClick: () => {
        onNavigate('admin', 'monitor');
        onCloseMobile();
      },
    },
    {
      key: 'blueprint',
      label: 'Fit Review',
      icon: Cpu,
      active: viewMode === 'admin' && adminTab === 'blueprint',
      onClick: () => {
        onNavigate('admin', 'blueprint');
        onCloseMobile();
      },
    },
    {
      key: 'portal',
      label: 'User Portal',
      icon: Users,
      active: viewMode === 'user',
      badge: publicBundleCount > 0 ? publicBundleCount : undefined,
      onClick: () => {
        onNavigate('user');
        onCloseMobile();
      },
    },
    {
      key: 'tests',
      label: 'Tests',
      icon: ClipboardCheck,
      active: viewMode === 'admin' && adminTab === 'tests',
      badge: '20/20',
      onClick: () => {
        onNavigate('admin', 'tests');
        onCloseMobile();
      },
    },
  ];

  const engines = [
    {
      initials: 'G4',
      name: 'Gemma 4',
      role: aiMode === 'live' ? `${aiProviderLabel} · Live` : 'Fallback Simulator',
      live: aiMode === 'live',
      tone: 'bg-[#141414] text-white',
    },
    {
      initials: 'CG',
      name: 'CanvasGate',
      role: 'Deterministic · 50/50',
      live: true,
      tone: 'bg-[#ECEBE4] text-[#141414]',
    },
    {
      initials: 'CX',
      name: 'Codex Fit',
      role: 'Repo Analyzer',
      live: true,
      tone: 'bg-[#F3F2EC] text-[#4A4A46]',
    },
  ];

  const content = (
    <aside className="flex h-full w-[248px] flex-col border-r border-[#EAEAE4] bg-white px-4 py-5 select-none">
      {/* Brand Wordmark */}
      <div className="flex items-center justify-between px-2.5 pb-6">
        <button
          type="button"
          onClick={() => {
            onNavigate('admin', 'studio');
            onCloseMobile();
          }}
          aria-label="Boundle Home"
          className="flex items-center text-left focus-visible:outline-2 focus-visible:outline-[#141414] rounded-md"
        >
          <img
            src="/boundle-logo.png"
            alt="Boundle"
            className="h-6 w-auto object-contain"
          />
        </button>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Close navigation"
          className="rounded-lg p-1 text-[#62625E] hover:bg-[#F3F2EC] lg:hidden"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Primary Navigation */}
      <nav aria-label="Primary" className="space-y-0.5">
        {navItems.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.key}
              type="button"
              onClick={item.onClick}
              aria-current={item.active ? 'page' : undefined}
              className={`flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-[13.5px] transition-colors ${
                item.active
                  ? 'bg-[#F4F3EE] font-semibold text-[#141414]'
                  : 'font-medium text-[#62625E] hover:bg-[#F8F7F3] hover:text-[#141414]'
              }`}
            >
              <span className="flex items-center gap-3">
                <Icon
                  className={`h-[17px] w-[17px] ${item.active ? 'text-[#141414]' : 'text-[#73726D]'}`}
                  strokeWidth={1.75}
                />
                <span>{item.label}</span>
              </span>
              {item.badge !== undefined && (
                <span
                  className={`rounded-md px-1.5 py-0.5 text-[11px] font-medium tabular-nums ${
                    item.active
                      ? 'bg-white text-[#141414]'
                      : 'bg-[#F3F2EC] text-[#62625E]'
                  }`}
                >
                  {item.badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Workspaces (mirrors Projects section) */}
      <div className="mt-7">
        <div className="flex items-center justify-between px-3 pb-2">
          <span className="text-[11.5px] font-medium text-[#8A8983]">Workspaces</span>
          <button
            type="button"
            onClick={() => {
              onOpenNewWorkspace();
              onCloseMobile();
            }}
            title="New Company Workspace"
            aria-label="New Company Workspace"
            className="rounded-md p-1 text-[#62625E] transition hover:bg-[#F3F2EC] hover:text-[#141414]"
          >
            <Plus className="h-3.5 w-3.5" />
          </button>
        </div>
        <div className="space-y-0.5">
          {workspaces.map((ws) => {
            const selected = ws.id === activeWorkspace.id;
            const totalItems = ws.ideas.length + ws.bundles.length;
            return (
              <button
                key={ws.id}
                type="button"
                onClick={() => {
                  onSelectWorkspace(ws.id);
                  onCloseMobile();
                }}
                className={`flex w-full items-center justify-between rounded-xl px-3 py-2 text-left text-[13px] transition-colors ${
                  selected
                    ? 'bg-[#F4F3EE] font-semibold text-[#141414]'
                    : 'font-medium text-[#62625E] hover:bg-[#F8F7F3] hover:text-[#141414]'
                }`}
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <WorkspaceIcon id={ws.id} />
                  <span className="truncate">{ws.name}</span>
                </span>
                {totalItems > 0 && (
                  <span className="ml-2 shrink-0 rounded-md bg-[#F2F1EB] px-1.5 py-0.5 text-[11px] font-medium tabular-nums text-[#62625E]">
                    {totalItems}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Pipeline Engines (mirrors Members section) */}
      <div className="mt-7 flex-1">
        <div className="flex items-center justify-between px-3 pb-2.5">
          <span className="text-[11.5px] font-medium text-[#8A8983]">Pipeline Engines</span>
        </div>
        <div className="space-y-2.5 px-2">
          {engines.map((engine) => (
            <div key={engine.name} className="flex items-center gap-2.5 px-1">
              <div
                className={`relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold tracking-tight ${engine.tone}`}
              >
                {engine.initials}
                <span
                  aria-hidden="true"
                  className={`absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full border-2 border-white ${
                    engine.live ? 'bg-emerald-600' : 'bg-amber-500'
                  }`}
                />
              </div>
              <div className="min-w-0">
                <div className="truncate text-[13px] font-medium leading-tight text-[#141414]">
                  {engine.name}
                </div>
                <div className="truncate text-[11px] text-[#8A8983]">{engine.role}</div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Bottom Account Switcher (1 Super Admin, Dept Admins, 3 Members) + Manage Admins */}
      <div className="mt-5 space-y-2.5 border-t border-[#EAEAE4] pt-3.5 px-1">
        <div className="px-1">
          <div className="flex items-center justify-between">
            <span className="text-[10.5px] font-medium uppercase tracking-wider text-[#8A8983]">
              Cont Demo Activ
            </span>
            <button
              type="button"
              onClick={() => {
                onOpenManageUsers();
                onCloseMobile();
              }}
              className="text-[11px] font-semibold text-[#141414] underline decoration-[#CFCFC6] underline-offset-2 hover:decoration-[#141414]"
            >
              {isSuperAdmin ? '+ Admin nou' : `Conturi (${users.length})`}
            </button>
          </div>
          <select
            aria-label="Cont Demo Activ"
            value={activeUser.id}
            onChange={(e) => {
              const found = users.find((u) => u.id === e.target.value);
              if (found) onSelectUser(found);
            }}
            className="mt-1 block w-full rounded-xl border border-[#DFDED7] bg-[#F6F5EF] px-2.5 py-1.5 text-xs font-semibold text-[#141414] focus:border-[#141414] focus:outline-none"
          >
            <optgroup label="Admin Suprem">
              {superAdmins.map((u) => (
                <option key={u.id} value={u.id}>
                  ★ {u.name} (Admin Suprem)
                </option>
              ))}
            </optgroup>
            <optgroup label="Admini Departament">
              {deptAdmins.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name} · {u.department}
                </option>
              ))}
            </optgroup>
            <optgroup label="Membri (User Portal)">
              {members.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name} (Membru)
                </option>
              ))}
            </optgroup>
          </select>
        </div>

        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => {
              onOpenEditStack();
              onCloseMobile();
            }}
            className="flex min-w-0 flex-1 items-center gap-2.5 rounded-xl px-2 py-1.5 text-left transition hover:bg-[#F4F3EE]"
          >
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#F4F3EE] text-[#141414]">
              <SlidersHorizontal className="h-3.5 w-3.5" />
            </span>
            <span className="min-w-0">
              <span className="block truncate text-[12.5px] font-medium text-[#141414]">
                {isSuperAdmin ? 'Memory & Rules' : 'Stack & Gate'}
              </span>
              <span className="block truncate text-[11px] text-[#8A8983]">
                {(activeWorkspace.canvasGate?.canvasFile ?? 'BundleForge Idea Filter.canvas').replace('.canvas', '')}
              </span>
            </span>
          </button>

          {isSuperAdmin && (
            <button
              type="button"
              onClick={onResetDemo}
              title="Reset all demo workspaces and Monitor runs"
              aria-label="Reset demo data"
              className="rounded-lg p-2 text-[#62625E] transition hover:bg-[#F4F3EE] hover:text-[#141414]"
            >
              <RotateCcw className="h-4 w-4" strokeWidth={1.75} />
            </button>
          )}
        </div>
      </div>
    </aside>
  );

  return (
    <>
      {/* Desktop persistent sidebar */}
      <div className="hidden lg:block lg:sticky lg:top-0 lg:h-screen">{content}</div>

      {/* Mobile slide-over drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/30 backdrop-blur-[1px]"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="relative z-10 h-full">{content}</div>
        </div>
      )}
    </>
  );
}
