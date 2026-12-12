import {
  LayoutGrid,
  Activity,
  Cpu,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  X,
  Zap,
  Sparkles,
  Radio,
  Folder,
  Network,
  Search,
  Calendar,
  Map as MapIcon,
  BarChart3,
  LogOut,
  Users,
} from 'lucide-react';
import type { Account, AIMode, PremiumFeatureKey, Workspace } from '../types';
import { formatShortModelName } from '../services/aiEngine';

export type AdminTab =
  | 'studio'
  | 'graph'
  | 'statistics'
  | 'blueprint'
  | 'monitor'
  | 'artist-research'
  | 'lineup-optimizer'
  | 'digital-twin';

interface SidebarProps {
  workspaces: Workspace[];
  activeWorkspace: Workspace;
  adminTab: AdminTab;
  activeUser: Account;
  aiMode: AIMode;
  aiProviderLabel: string;
  activeLocalModel: string;
  availableLocalModels: string[];
  loadedLocalModels: string[];
  monitorRunCount: number;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onSelectWorkspace: (id: string) => void;
  onChangeLocalModel: (model: string) => void;
  onOpenManageUsers: () => void;
  onLogout: () => void;
  onNavigate: (tab: AdminTab) => void;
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
  adminTab,
  activeUser,
  aiMode,
  aiProviderLabel,
  activeLocalModel,
  availableLocalModels,
  loadedLocalModels,
  monitorRunCount,
  mobileOpen,
  onCloseMobile,
  onSelectWorkspace,
  onChangeLocalModel,
  onOpenManageUsers,
  onLogout,
  onNavigate,
  onOpenNewWorkspace,
  onOpenEditStack,
  onResetDemo,
}: SidebarProps) {
  const isAdmin = activeUser.role === 'admin';
  const isDeptAdmin = activeUser.role === 'departmentAdmin';
  const hasPremium = (feature: PremiumFeatureKey) =>
    Boolean(activeWorkspace.premiumFeatures?.includes(feature));

  const navItems: Array<{
    key: AdminTab;
    label: string;
    suffix?: string;
    icon: typeof LayoutGrid;
    active: boolean;
    badge?: string | number;
    onClick: () => void;
  }> = [
    {
      key: 'studio',
      label: 'Idea Studio',
      icon: LayoutGrid,
      active: adminTab === 'studio',
      badge: activeWorkspace.ideas.length || undefined,
      onClick: () => {
        onNavigate('studio');
        onCloseMobile();
      },
    },
    {
      key: 'graph',
      label: 'Idea Graph',
      icon: Network,
      active: adminTab === 'graph',
      badge: activeWorkspace.bundles.length || undefined,
      onClick: () => {
        onNavigate('graph');
        onCloseMobile();
      },
    },
    ...(activeUser.role !== 'member'
      ? [
          {
            key: 'statistics' as AdminTab,
            label: 'Statistici',
            icon: BarChart3,
            active: adminTab === 'statistics',
            onClick: () => {
              onNavigate('statistics');
              onCloseMobile();
            },
          },
        ]
      : []),
    ...(hasPremium('artist-research')
      ? [
          {
            key: 'artist-research' as AdminTab,
            label: 'Artist Research',
            suffix: '(plus)',
            icon: Search,
            active: adminTab === 'artist-research',
            onClick: () => {
              onNavigate('artist-research');
              onCloseMobile();
            },
          },
        ]
      : []),
    ...(hasPremium('lineup-optimizer')
      ? [
          {
            key: 'lineup-optimizer' as AdminTab,
            label: 'Lineup Optimizer',
            suffix: '(plus)',
            icon: Calendar,
            active: adminTab === 'lineup-optimizer',
            onClick: () => {
              onNavigate('lineup-optimizer');
              onCloseMobile();
            },
          },
        ]
      : []),
    ...(hasPremium('digital-twin')
      ? [
          {
            key: 'digital-twin' as AdminTab,
            label: 'NIBIRU 3D Map',
            suffix: '(plus)',
            icon: MapIcon,
            active: adminTab === 'digital-twin',
            onClick: () => {
              onNavigate('digital-twin');
              onCloseMobile();
            },
          },
        ]
      : []),
    {
      key: 'monitor',
      label: 'Monitor',
      icon: Activity,
      active: adminTab === 'monitor',
      badge: monitorRunCount > 0 ? monitorRunCount : undefined,
      onClick: () => {
        onNavigate('monitor');
        onCloseMobile();
      },
    },
    {
      key: 'blueprint',
      label: 'Fit Review',
      icon: Cpu,
      active: adminTab === 'blueprint',
      onClick: () => {
        onNavigate('blueprint');
        onCloseMobile();
      },
    },
  ];

  const shortModel = formatShortModelName(activeLocalModel || 'google/gemma-4-e4b');
  const modelInitials = shortModel.toLowerCase().includes('qwen')
    ? 'Q3'
    : shortModel.toLowerCase().includes('gemma')
      ? 'G4'
      : 'LM';

  const engines = [
    {
      initials: modelInitials,
      name: shortModel,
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
            onNavigate('studio');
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
              <span className="flex min-w-0 items-center gap-3">
                <Icon
                  className={`h-[17px] w-[17px] shrink-0 ${item.active ? 'text-[#141414]' : 'text-[#73726D]'}`}
                  strokeWidth={1.75}
                />
                <span className="truncate">
                  {item.label}
                  {item.suffix && (
                    <span className="ml-1 text-[11.5px] font-normal text-[#8A8983]">
                      {item.suffix}
                    </span>
                  )}
                </span>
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
        <div className="mt-3 px-2">
          <label className="block text-[10.5px] font-medium uppercase tracking-wider text-[#8A8983]">
            Model Local (LM Studio)
            <select
              aria-label="Model Local"
              value={activeLocalModel}
              onChange={(e) => onChangeLocalModel(e.target.value)}
              className="mt-1 block w-full rounded-xl border border-[#DFDED7] bg-[#F6F5EF] px-2 py-1.5 font-mono text-[11px] font-medium normal-case tracking-normal text-[#141414] focus:border-[#141414] focus:outline-none"
            >
              {availableLocalModels.map((m) => (
                <option key={m} value={m}>
                  {loadedLocalModels.includes(m) ? `● ${m}` : m}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      {/* Bottom Authenticated Account Card + Invites + Stack & Sign out */}
      <div className="mt-5 space-y-2.5 border-t border-[#EAEAE4] pt-3.5 px-1">
        <div className="rounded-xl border border-[#E7E6E0] bg-[#F6F5EF] p-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <span
                className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold ${
                  isAdmin
                    ? 'bg-[#141414] text-white'
                    : isDeptAdmin
                      ? 'bg-[#E5E2D7] text-[#141414]'
                      : 'bg-white text-[#52524E]'
                }`}
              >
                {activeUser.initials}
              </span>
              <div className="min-w-0">
                <div className="flex items-center gap-1">
                  <span className="truncate text-[12.5px] font-semibold text-[#141414]">
                    {activeUser.name}
                  </span>
                </div>
                <div className="truncate text-[10.5px] text-[#7A7973]">
                  {isAdmin
                    ? 'Admin · Toate dep.'
                    : isDeptAdmin
                      ? `Dept Admin · ${activeUser.department}`
                      : 'Membru'}
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={onLogout}
              title="Sign out"
              aria-label="Sign out"
              className="rounded-lg p-1.5 text-[#62625E] transition hover:bg-white hover:text-[#141414]"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
          </div>

          {isAdmin && (
            <button
              type="button"
              onClick={() => {
                onOpenManageUsers();
                onCloseMobile();
              }}
              className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg border border-[#DFDED7] bg-white px-2.5 py-1.5 text-[11.5px] font-semibold text-[#141414] transition hover:border-[#141414]"
            >
              <Users className="h-3.5 w-3.5" />
              <span>Accounts &amp; Invites</span>
            </button>
          )}
        </div>

        {(isAdmin || isDeptAdmin) && (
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
                  {isAdmin ? 'Memory & Rules' : 'Stack & Gate'}
                </span>
                <span className="block truncate text-[11px] text-[#8A8983]">
                  {(activeWorkspace.canvasGate?.canvasFile ?? 'BundleForge Idea Filter.canvas').replace('.canvas', '')}
                </span>
              </span>
            </button>

            {isAdmin && (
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
        )}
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
