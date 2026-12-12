import {
  Search,
  SlidersHorizontal,
  ArrowUpDown,
  Plus,
  Menu,
  Crown,
} from 'lucide-react';
import type { DemoUser, Workspace } from '../types';

export type SortOrder = 'recent' | 'feasibility' | 'upvotes';

interface KpiHeaderBandProps {
  workspace: Workspace;
  activeUser: DemoUser;
  searchQuery: string;
  sortOrder: SortOrder;
  onSearchChange: (q: string) => void;
  onCycleSort: () => void;
  onOpenEditStack: () => void;
  onOpenManageUsers: () => void;
  onToggleComposer: () => void;
  onOpenMobileMenu: () => void;
}

const SORT_LABELS: Record<SortOrder, string> = {
  recent: 'Recent',
  feasibility: 'Feasibility',
  upvotes: 'Upvotes',
};

export function KpiHeaderBand({
  workspace,
  activeUser,
  searchQuery,
  sortOrder,
  onSearchChange,
  onCycleSort,
  onOpenEditStack,
  onOpenManageUsers,
  onToggleComposer,
  onOpenMobileMenu,
}: KpiHeaderBandProps) {
  const userRoleTag =
    activeUser.role === 'admin'
      ? 'Admin'
      : activeUser.role === 'departmentAdmin'
        ? `Dept Admin · ${activeUser.department}`
        : 'Membru';

  return (
    <div className="border-b border-[#EAEAE4] bg-[#F6F5EF]">
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 lg:px-8">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <button
            type="button"
            onClick={onOpenMobileMenu}
            aria-label="Open navigation"
            className="rounded-lg border border-[#E2E1DA] bg-white p-2 text-[#141414] lg:hidden"
          >
            <Menu className="h-4 w-4" />
          </button>

          <div className="relative flex w-full max-w-sm items-center">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute left-0 h-4 w-4 text-[#73726D]"
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              aria-label="Search ideas, bundles, or runs"
              placeholder={`Search ${workspace.name} ideas & bundles...`}
              className="w-full bg-transparent py-1.5 pl-6 pr-3 text-[13.5px] text-[#141414] placeholder-[#8A8983] focus:outline-none"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 sm:gap-3">
          <button
            type="button"
            onClick={onCycleSort}
            className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[13px] font-medium text-[#4A4A46] transition hover:bg-[#ECEBE4] hover:text-[#141414]"
          >
            <ArrowUpDown className="h-3.5 w-3.5" />
            <span>Sort: {SORT_LABELS[sortOrder]}</span>
          </button>

          {activeUser.role !== 'member' && (
            <button
              type="button"
              onClick={onOpenEditStack}
              className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[13px] font-medium text-[#4A4A46] transition hover:bg-[#ECEBE4] hover:text-[#141414]"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>Stack ({workspace.techStack.length})</span>
            </button>
          )}

          <button
            type="button"
            onClick={onOpenManageUsers}
            disabled={activeUser.role !== 'admin'}
            className="inline-flex items-center gap-2 rounded-xl border border-[#DFDED7] bg-white px-2.5 py-1.5 text-[12.5px] font-medium text-[#141414] transition hover:border-[#141414] disabled:cursor-default disabled:hover:border-[#DFDED7]"
          >
            <span
              className={`flex h-5 w-5 items-center justify-center rounded-full text-[9.5px] font-semibold ${
                activeUser.role === 'admin'
                  ? 'bg-[#141414] text-white'
                  : 'bg-[#F4F3EE] text-[#141414]'
              }`}
            >
              {activeUser.initials}
            </span>
            <span className="max-w-[160px] truncate">{activeUser.name}</span>
            <span className="hidden items-center gap-1 rounded-md bg-[#F4F3EE] px-1.5 py-0.5 text-[10.5px] font-semibold text-[#52524E] sm:inline-flex">
              {activeUser.role === 'admin' && <Crown className="h-2.5 w-2.5 text-amber-600" />}
              {userRoleTag}
            </span>
          </button>

          <button
            type="button"
            onClick={onToggleComposer}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#141414] px-4 py-2 text-[13px] font-medium text-white transition hover:bg-[#2A2A2A] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#141414]"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Submit idea</span>
          </button>
        </div>
      </div>
    </div>
  );
}
