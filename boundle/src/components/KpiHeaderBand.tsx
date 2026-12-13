import { useEffect, useRef, useState } from 'react';
import {
  Search,
  Plus,
  Menu,
  ArrowLeftRight,
  LogOut,
  ChevronDown,
  X,
} from 'lucide-react';
import type { DemoUser, Workspace } from '../types';

export type SortOrder = 'recent' | 'feasibility' | 'upvotes';

interface KpiHeaderBandProps {
  workspace: Workspace;
  activeUser: DemoUser;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onLogout: () => void;
  onToggleComposer: () => void;
  onOpenMobileMenu: () => void;
}

export function KpiHeaderBand({
  workspace,
  activeUser,
  searchQuery,
  onSearchChange,
  onLogout,
  onToggleComposer,
  onOpenMobileMenu,
}: KpiHeaderBandProps) {
  const [menuOpen, setMenuOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(Boolean(searchQuery));
  const menuRef = useRef<HTMLDivElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (searchOpen) {
      searchInputRef.current?.focus();
    }
  }, [searchOpen]);

  useEffect(() => {
    if (!menuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [menuOpen]);

  const userRoleTag =
    activeUser.role === 'admin'
      ? 'Admin General'
      : activeUser.role === 'departmentAdmin'
        ? `Admin Departament · ${activeUser.department}`
        : 'Membru';

  const isExpanded = searchOpen || searchQuery.length > 0;

  return (
    <div className="border-b border-[#EAEAE4] bg-[#F6F5EF]">
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 lg:px-8">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={onOpenMobileMenu}
            aria-label="Open navigation"
            className="rounded-lg border border-[#E2E1DA] bg-white p-2 text-[#141414] lg:hidden"
          >
            <Menu className="h-4 w-4" />
          </button>

          {/* Expandable magnifying-glass search */}
          {isExpanded ? (
            <div className="relative flex w-56 items-center transition-all duration-200 sm:w-72">
              <Search
                aria-hidden="true"
                className="pointer-events-none absolute left-2.5 h-3.5 w-3.5 text-[#73726D]"
              />
              <input
                ref={searchInputRef}
                type="text"
                value={searchQuery}
                onChange={(e) => onSearchChange(e.target.value)}
                onBlur={() => {
                  if (!searchQuery.trim()) setSearchOpen(false);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    onSearchChange('');
                    setSearchOpen(false);
                  }
                }}
                aria-label={`Search ${workspace.name}`}
                placeholder={`Search ${workspace.name}...`}
                className="w-full rounded-xl border border-[#141414] bg-white py-1.5 pl-8 pr-7 text-xs text-[#141414] placeholder-[#8A8983] focus:outline-none"
              />
              <button
                type="button"
                aria-label="Close search"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => {
                  onSearchChange('');
                  setSearchOpen(false);
                }}
                className="absolute right-2 rounded p-0.5 text-[#7A7973] hover:text-[#141414]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setSearchOpen(true)}
              aria-label="Search"
              title="Search"
              className="inline-flex h-8 w-8 items-center justify-center rounded-xl border border-[#DFDED7] bg-white text-[#52524E] transition hover:border-[#141414] hover:text-[#141414]"
            >
              <Search className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 sm:gap-2.5">
          {/* Top-Right Account Menu: Switch Account & Sign Out only */}
          <div className="relative" ref={menuRef}>
            <button
              type="button"
              onClick={() => setMenuOpen((o) => !o)}
              aria-expanded={menuOpen}
              className="inline-flex items-center gap-2 rounded-xl border border-[#DFDED7] bg-white px-2.5 py-1.5 text-[12.5px] font-medium text-[#141414] transition hover:border-[#141414]"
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
              <span className="max-w-[140px] truncate">{activeUser.name}</span>
              <span className="hidden rounded-md bg-[#F4F3EE] px-1.5 py-0.5 text-[10.5px] font-semibold text-[#52524E] sm:inline">
                {userRoleTag}
              </span>
              <ChevronDown className="h-3.5 w-3.5 text-[#7A7973]" />
            </button>

            {menuOpen && (
              <div className="absolute right-0 z-40 mt-1.5 w-52 rounded-xl border border-[#E2E1DA] bg-white p-1.5 shadow-lg">
                <div className="border-b border-[#F0EFE9] px-2.5 py-2">
                  <div className="truncate text-xs font-semibold text-[#141414]">
                    {activeUser.name}
                  </div>
                  <div className="truncate text-[11px] text-[#7A7973]">{activeUser.email}</div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onLogout();
                  }}
                  className="mt-1 flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-[#141414] transition hover:bg-[#F6F5EF]"
                >
                  <ArrowLeftRight className="h-3.5 w-3.5 text-[#62625E]" />
                  <span>Schimbă contul</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMenuOpen(false);
                    onLogout();
                  }}
                  className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-[#52524E] transition hover:bg-[#F6F5EF] hover:text-[#141414]"
                >
                  <LogOut className="h-3.5 w-3.5 text-[#62625E]" />
                  <span>Delogare</span>
                </button>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={onToggleComposer}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#141414] px-3.5 py-1.5 text-[12.5px] font-medium text-white transition hover:bg-[#2A2A2A] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#141414]"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Submit idea</span>
          </button>
        </div>
      </div>
    </div>
  );
}
