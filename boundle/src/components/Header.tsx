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
  Users,
} from 'lucide-react';
import type { Account, AIMode, PremiumFeatureKey, Workspace } from '../types';
import { formatShortModelName } from '../services/aiEngine';

export type AdminTab =
  | 'studio'
  | 'graph'
  | 'statistics'
  | 'accounts'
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
    ...(isAdmin
      ? [
          {
            key: 'accounts' as AdminTab,
            label: 'Conturi',
            icon: Users,
            active: adminTab === 'accounts',
            onClick: () => {
              onNavigate('accounts');
              onCloseMobile();
            },
          },
        ]
      : []),
  ];

  const shortModel = formatShortModelName(activeLocalModel || 'google/gemma-4-e4b');
  const modelInitials = shortModel.toLowerCase().includes('qwen')
    ? 'Q3'
    : shortModel.toLowerCase().includes('gemma')
      ? 'G4'
      : 'LM';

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

      {/* Unified Pipeline, Model & Stack Card */}
      <div className="mt-6 flex-1 px-1">
        <div className="mb-2 px-2 text-[11px] font-medium text-[#8A8983]">
          Pipeline &amp; Stack
        </div>
        <div className="space-y-2.5 rounded-2xl border border-[#EAEAE4] bg-[#FAFAF7] p-2.5">
          {/* Active LLM + Inline Model Selector */}
          <div className="flex items-center gap-2">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#141414] text-[10.5px] font-semibold text-white">
              {modelInitials}
            </span>
            <div className="min-w-0 flex-1">
              <div className="truncate text-[12px] font-semibold leading-tight text-[#141414]">
                {shortModel}
              </div>
              <div className="truncate text-[10.5px] text-[#7A7973]">
                {aiMode === 'live' ? `${aiProviderLabel} · Live` : 'Fallback Simulator'}
              </div>
            </div>
          </div>

          <select
            aria-label="Model Local (LM Studio)"
            value={activeLocalModel}
            onChange={(e) => onChangeLocalModel(e.target.value)}
            className="block w-full rounded-xl border border-[#DFDED7] bg-white px-2 py-1.5 font-mono text-[10.5px] font-medium text-[#141414] focus:border-[#141414] focus:outline-none"
          >
            {availableLocalModels.map((m) => (
              <option key={m} value={m}>
                {loadedLocalModels.includes(m) ? `● ${m}` : m}
              </option>
            ))}
          </select>

          {/* Compact CanvasGate & Codex Fit chips */}
          <div className="flex items-center gap-1.5 text-[10.5px] font-medium text-[#52524E]">
            <span className="flex-1 truncate rounded-lg border border-[#E7E6E0] bg-white px-2 py-1 text-center">
              CanvasGate · 50/50
            </span>
            <span className="flex-1 truncate rounded-lg border border-[#E7E6E0] bg-white px-2 py-1 text-center">
              Codex Fit
            </span>
          </div>

          {/* Integrated Stack button */}
          {(isAdmin || isDeptAdmin) && (
            <button
              type="button"
              onClick={() => {
                onOpenEditStack();
                onCloseMobile();
              }}
              className="flex w-full items-center justify-between rounded-xl border border-[#DFDED7] bg-white px-2.5 py-1.5 text-left text-[11.5px] font-medium text-[#141414] transition hover:border-[#141414]"
            >
              <span className="flex items-center gap-1.5">
                <SlidersHorizontal className="h-3.5 w-3.5 text-[#52524E]" />
                <span>Stack &amp; Gate</span>
              </span>
              <span className="rounded-md bg-[#F4F3EE] px-1.5 py-0.5 text-[10.5px] font-semibold tabular-nums text-[#52524E]">
                {activeWorkspace.techStack.length}
              </span>
            </button>
          )}
        </div>
      </div>

      {/* Bottom Admin Settings & Reset */}
      {(isAdmin || isDeptAdmin) && (
        <div className="mt-5 border-t border-[#EAEAE4] pt-3.5 px-1">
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
        </div>
      )}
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
